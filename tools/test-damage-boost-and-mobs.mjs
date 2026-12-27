/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  UNBOOSTED_DAMAGE_TYPES,
  damageBoostEligibility,
  isUnboostedDamageType
} from "../module/rules/damage-types.mjs";
import { gcBoostable } from "../module/apps/gc/npc-card-dice.mjs";
import {
  createMobBatchRecord,
  finishMobAction,
  inspectPendingMobBatch,
  mobAttackBlocked,
  reconcileMobBatch,
  validateMobPair
} from "../module/apps/gc/console-turn.mjs";
import { spendWeaponShots } from "../module/apps/ammunition-use.mjs";

const ALL_16_BANNED_TYPES = [
  "acid",
  "bang",
  "cold",
  "collision",
  "contagion",
  "electrical",
  "explosive",
  "falling",
  "fire",
  "flash",
  "heat",
  "laser",
  "sneak attack",
  "stress",
  "subdual",
  "vacuum"
];

test("all 16 banned damage types block action-die boosts identically across player and GC rules (pp.333–340)", () => {
  for (const type of ALL_16_BANNED_TYPES) {
    assert.equal(UNBOOSTED_DAMAGE_TYPES.has(type), true, `${type} in UNBOOSTED_DAMAGE_TYPES`);
    assert.equal(isUnboostedDamageType(type), true, `${type} blocked`);
    const card = { checkKind: "damage", rawTotal: 10, damageProfile: { kind: "lethal", type } };
    const result = damageBoostEligibility(card);
    assert.equal(result.allowed, false, `${type} must not be boostable`);
    assert.equal(gcBoostable(card), false, `GC boost must reject ${type} damage`);
  }
  // Subdual and stress kinds are also barred even when profile.type is empty.
  assert.equal(
    damageBoostEligibility({ checkKind: "damage", damageProfile: { kind: "subdual", type: "" } }).allowed,
    false
  );
  assert.equal(
    damageBoostEligibility({ checkKind: "damage", damageProfile: { kind: "stress", type: "" } }).allowed,
    false
  );
  // Lowercase "flashbang" alias is also barred.
  assert.equal(isUnboostedDamageType("flashbang"), true);
  // Plain lethal weapon damage is boostable once (max 1 action die per damage result, p.61).
  const lethal = { checkKind: "damage", rawTotal: 9, damageProfile: { kind: "lethal", type: "" } };
  assert.equal(damageBoostEligibility(lethal).allowed, true);
  assert.equal(gcBoostable(lethal), true);
  assert.equal(damageBoostEligibility({ ...lethal, boostSpent: 1 }).allowed, false);
  assert.equal(gcBoostable({ ...lethal, gcBoosts: [{ total: 3 }] }), false);
});

test("mixed damage components allow boosting only the permitted component and reject all-banned mixes", () => {
  const mixed = {
    checkKind: "damage",
    rawTotal: 14,
    damageComponents: [
      { label: "Pistol", kind: "lethal", type: "", amount: 8 },
      { label: "Sneak Attack", kind: "lethal", type: "sneak attack", amount: 6 }
    ]
  };
  const ok = damageBoostEligibility(mixed);
  assert.equal(ok.allowed, true);
  assert.equal(ok.partial, true);
  assert.equal(ok.boostableComponents.length, 1);
  assert.equal(ok.boostableComponents[0].label, "Pistol");
  assert.deepEqual(ok.blockedTypes, ["sneak attack"]);

  const allBanned = {
    checkKind: "damage",
    rawTotal: 12,
    damageComponents: [
      { label: "Fire", kind: "lethal", type: "fire", amount: 6 },
      { label: "Acid", kind: "lethal", type: "acid", amount: 6 }
    ]
  };
  const blocked = damageBoostEligibility(allBanned);
  assert.equal(blocked.allowed, false);
  assert.deepEqual(blocked.blockedTypes, ["fire", "acid"]);
});

test("durable mob batches persist stable pair operationIds, revalidate before rolling, and reconcile reloads cleanly", () => {
  const mkWeapon = (id, ammoVal = 6) => ({
    id,
    name: "9mm Pistol",
    type: "weapon",
    system: { range: 20, qualities: "", ammo: { value: ammoVal, max: 12 } }
  });
  const w1 = mkWeapon("w1", 6);
  const w2 = mkWeapon("w2", 0); // out of ammo
  const m1 = {
    id: "c1",
    name: "Guard 1",
    initiative: 12,
    isDefeated: false,
    actor: {
      uuid: "Actor.g1",
      statuses: new Set(),
      items: Object.assign([w1], { get: id => (id === "w1" ? w1 : null) })
    },
    token: { uuid: "Scene.s1.Token.g1", x: 0, y: 0, width: 1, height: 1, disposition: -1 }
  };
  const m2 = {
    id: "c2",
    name: "Guard 2",
    initiative: 12,
    isDefeated: false,
    actor: {
      uuid: "Actor.g2",
      statuses: new Set(),
      items: Object.assign([w2], { get: id => (id === "w2" ? w2 : null) })
    },
    token: { uuid: "Scene.s1.Token.g2", x: 100, y: 0, width: 1, height: 1, disposition: -1 }
  };
  const target = {
    id: "c3",
    name: "Agent",
    initiative: 10,
    isDefeated: false,
    actor: { uuid: "Actor.a1", statuses: new Set(), items: [] },
    token: { uuid: "Scene.s1.Token.a1", x: 300, y: 0, width: 1, height: 1, disposition: 1 }
  };
  const combatants = [m1, m2, target];
  const combat = {
    id: "cmb1",
    started: true,
    round: 1,
    turn: 0,
    combatant: m1,
    scene: { id: "s1" },
    turns: combatants,
    combatants: Object.assign(combatants, { get: id => combatants.find(c => c.id === id) })
  };
  const weaponGroup = {
    id: "w1",
    name: "9mm Pistol",
    items: new Map([
      ["c1", w1],
      ["c2", w2]
    ]),
    without: []
  };
  const batch = createMobBatchRecord({
    combat,
    weapon: weaponGroup,
    attackers: [m1, m2],
    targets: [target],
    batchId: "batch-1"
  });
  assert.equal(batch.pairs.length, 2);
  assert.equal(batch.pairs[0].operationId, "batch-1:p0");
  assert.equal(batch.pairs[1].operationId, "batch-1:p1");

  // Pair 0 validates cleanly; pair 1 fails immediately on 0 ammunition.
  assert.equal(validateMobPair(combat, batch, batch.pairs[0]).ok, true);
  const emptyAmmo = validateMobPair(combat, batch, batch.pairs[1]);
  assert.equal(emptyAmmo.ok, false);
  assert.match(emptyAmmo.reason, /ammunition/i);

  // Scene change or token identity change blocks execution immediately.
  assert.equal(validateMobPair(combat, batch, batch.pairs[0], { currentSceneId: "s2" }).ok, false);
  m1.token.uuid = "Scene.s1.Token.other";
  assert.equal(validateMobPair(combat, batch, batch.pairs[0]).ok, false);
  m1.token.uuid = "Scene.s1.Token.g1";

  // Reload reconciliation recovers existing card without re-rolling, leaves pair 1 pending, and flags duplicate cards.
  m1.flags = { spycraft2: { mobActionReceipts: { key: "1:0", ops: ["batch-1:p0"] } } };
  const card0 = {
    id: "msg-0",
    flags: { spycraft2: { mobOperationId: "batch-1:p0", attackResolution: { hit: true } } }
  };
  const rec = reconcileMobBatch(batch, { messages: [card0], combat });
  assert.equal(rec.batch.pairs[0].state, "resolved");
  assert.equal(rec.batch.pairs[0].cardId, "msg-0");
  assert.equal(rec.pendingPairs.length, 1);
  assert.equal(rec.pendingPairs[0].operationId, "batch-1:p1");

  // Exhausted action budget preserves GC override by default (warns via overBudget), while strict mode rejects.
  m1.parent = combat;
  m1.flags = { spycraft2: { actions: { round: 1, used: 2 } } };
  const overGc = validateMobPair(combat, batch, batch.pairs[0]);
  assert.equal(overGc.ok, true);
  assert.equal(overGc.overBudget, true);
  const overStrict = validateMobPair(combat, batch, batch.pairs[0], { allowOverBudget: false });
  assert.equal(overStrict.ok, false);
  m1.flags = { spycraft2: { mobActionReceipts: { key: "1:0", ops: ["batch-1:p0"] } } };

  const dup = reconcileMobBatch(batch, { messages: [card0, { ...card0, id: "msg-dup" }], combat });
  assert.equal(dup.needsReviewPairs.length, 1);
  assert.equal(dup.needsReviewPairs[0].state, "review-required");

  // inspectPendingMobBatch detects an unfinished saved batch for the current turn and reconciles it before resuming.
  combat.flags = { spycraft2: { mobAttack: batch } };
  const pending = inspectPendingMobBatch(combat, { messages: [card0] });
  assert.ok(pending);
  assert.equal(pending.completedMemberIds.length, 1);
  assert.equal(pending.pendingPairs.length, 1);
  assert.equal(pending.pendingPairs[0].operationId, "batch-1:p1");
});

test("mob reconciliation uses operation-specific action and ammo receipts and resumes unfinished action-paid cards", async () => {
  const prevGame = globalThis.game;
  const prevUi = globalThis.ui;
  globalThis.game = { settings: { get: () => true } };
  globalThis.ui = { notifications: { info: () => {}, warn: () => {} } };
  try {
    const w1 = {
      id: "w1",
      name: "9mm Pistol",
      type: "weapon",
      parent: { id: "a1" },
      flags: { spycraft2: {} },
      system: {
        range: 20,
        qualities: "",
        ammo: "12M2",
        shotsLoaded: 6,
        shotsSpare: 6
      },
      async update(patch) {
        if ("system.shotsLoaded" in patch) this.system.shotsLoaded = patch["system.shotsLoaded"];
        if ("system.shotsSpare" in patch) this.system.shotsSpare = patch["system.shotsSpare"];
        if ("flags.spycraft2.mobAmmoReceipts" in patch)
          this.flags.spycraft2.mobAmmoReceipts = patch["flags.spycraft2.mobAmmoReceipts"];
        for (const [k, v] of Object.entries(patch)) {
          if (k.startsWith("flags.spycraft2.mobAmmoReceipts.-=")) {
            const delKey = k.slice("flags.spycraft2.mobAmmoReceipts.-=".length);
            delete this.flags.spycraft2.mobAmmoReceipts?.[delKey];
          } else if (k.startsWith("flags.spycraft2.mobAmmoReceipts.")) {
            const addKey = k.slice("flags.spycraft2.mobAmmoReceipts.".length);
            this.flags.spycraft2.mobAmmoReceipts ??= {};
            this.flags.spycraft2.mobAmmoReceipts[addKey] = v;
          }
        }
      }
    };
    const m1 = {
      id: "c1",
      name: "Guard 1",
      initiative: 12,
      isDefeated: false,
      flags: { spycraft2: { actions: { round: 1, used: 1 } } }, // earlier half action spent BEFORE mob attack
      actor: {
        uuid: "Actor.g1",
        statuses: new Set(),
        items: Object.assign([w1], { get: id => (id === "w1" ? w1 : null) })
      },
      token: { uuid: "Scene.s1.Token.g1", x: 0, y: 0, width: 1, height: 1, disposition: -1 }
    };
    const target = {
      id: "c2",
      name: "Agent",
      initiative: 10,
      isDefeated: false,
      actor: { uuid: "Actor.a1", statuses: new Set(), items: [] },
      token: { uuid: "Scene.s1.Token.a1", x: 300, y: 0, width: 1, height: 1, disposition: 1 }
    };
    const combatants = [m1, target];
    const combat = {
      id: "cmb2",
      started: true,
      round: 1,
      turn: 0,
      combatant: m1,
      scene: { id: "s1" },
      turns: combatants,
      combatants: Object.assign(combatants, { get: id => combatants.find(c => c.id === id) })
    };
    m1.parent = combat;
    const weaponGroup = { id: "w1", name: "9mm Pistol", items: new Map([["c1", w1]]), without: [] };
    const batch = createMobBatchRecord({
      combat,
      weapon: weaponGroup,
      attackers: [m1],
      targets: [target],
      batchId: "batch-2",
      groupKey: "group-a"
    });
    const opId = batch.pairs[0].operationId;

    // 1. An earlier half action (used: 1) must NOT mark this mob pair as action-paid without a matching operation receipt.
    const unresolvedCard = {
      id: "msg-unsettled",
      flags: { spycraft2: { mobOperationId: opId, shotsFired: 1 } }
    };
    const recBeforeReceipt = reconcileMobBatch(batch, { messages: [unresolvedCard], combat });
    assert.equal(recBeforeReceipt.batch.pairs[0].actionPaid, false);
    assert.equal(recBeforeReceipt.batch.pairs[0].ammoPaid, false);
    assert.equal(recBeforeReceipt.batch.pairs[0].state, "rolled");

    // Even if the card was manually resolved before action/ammo were spent, state stays rolled until receipts exist.
    const settledUnpaid = {
      id: "msg-settled-unpaid",
      flags: { spycraft2: { mobOperationId: opId, shotsFired: 1, attackResolution: { hit: true } } }
    };
    const recSettledUnpaid = reconcileMobBatch(batch, { messages: [settledUnpaid], combat });
    assert.equal(recSettledUnpaid.batch.pairs[0].resolved, true);
    assert.equal(recSettledUnpaid.batch.pairs[0].state, "rolled");
    assert.equal(recSettledUnpaid.unfinishedPairs.length, 1);

    // 2. Operation-specific ammo spending records mobAmmoReceipts[opId] and is idempotent on retry.
    const firstSpend = await spendWeaponShots(w1, 1, { mobOperationId: opId });
    assert.ok(firstSpend);
    assert.equal(w1.system.shotsLoaded, 5);
    assert.equal(w1.flags.spycraft2.mobAmmoReceipts[opId], 1);
    const secondSpend = await spendWeaponShots(w1, 1, { mobOperationId: opId });
    assert.equal(secondSpend, null);
    assert.equal(w1.system.shotsLoaded, 5);

    // 3. Once the operation-specific action receipt is recorded, state becomes action-paid, and inspectPendingMobBatch
    // STILL reports the batch as unfinished for group-a while NOT matching a different mob group (group-b) or turn.
    m1.flags.spycraft2.mobActionReceipts = { key: "1:0", ops: [opId] };
    combat.flags = { spycraft2: { mobAttack: batch } };
    assert.equal(inspectPendingMobBatch(combat, { messages: [unresolvedCard], groupKey: "group-b" }), null);
    assert.equal(
      inspectPendingMobBatch({ ...combat, turn: 1 }, { messages: [unresolvedCard], groupKey: "group-a" }),
      null
    );
    const recPaid = inspectPendingMobBatch(combat, { messages: [unresolvedCard], groupKey: "group-a" });
    assert.ok(recPaid);
    assert.equal(recPaid.batch.pairs[0].actionPaid, true);
    assert.equal(recPaid.batch.pairs[0].ammoPaid, true);
    assert.equal(recPaid.batch.pairs[0].state, "action-paid");
    assert.equal(recPaid.unfinishedPairs.length, 1);

    // 3b. Missing weapon on an unpaid shotsFired card marks review-required rather than silently paid, and persisted
    // review-required state is never overwritten on re-reconciliation.
    const noWeaponM1 = { ...m1, actor: { ...m1.actor, items: Object.assign([], { get: () => null }) } };
    const noWeaponCombat = {
      ...combat,
      turns: [noWeaponM1, target],
      combatants: Object.assign([noWeaponM1, target], { get: id => (id === "c1" ? noWeaponM1 : target) })
    };
    const recMissingWpn = reconcileMobBatch(batch, { messages: [unresolvedCard], combat: noWeaponCombat });
    assert.equal(recMissingWpn.batch.pairs[0].state, "review-required");
    assert.equal(recMissingWpn.batch.pairs[0].ammoPaid, false);
    const recPreserved = reconcileMobBatch(recMissingWpn.batch, { messages: [unresolvedCard], combat });
    assert.equal(recPreserved.batch.pairs[0].state, "review-required");

    // 3c. A rerolled mob card whose original is marked superseded reconciles cleanly to the live replacement,
    // while genuine duplicate (unsuperseded) cards still flag review-required.
    const supersededOrig = {
      id: "msg-orig",
      uuid: "ChatMessage.msg-orig",
      flags: {
        spycraft2: {
          mobOperationId: opId,
          shotsFired: 1,
          superseded: "ChatMessage.msg-repl",
          resolved: true
        }
      }
    };
    const replacementCard = {
      id: "msg-repl",
      uuid: "ChatMessage.msg-repl",
      flags: {
        spycraft2: {
          mobOperationId: opId,
          shotsFired: 1,
          attackResolution: { hit: true }
        }
      }
    };
    const recReroll = reconcileMobBatch(batch, { messages: [supersededOrig, replacementCard], combat });
    assert.equal(recReroll.batch.pairs[0].cardId, "msg-repl");
    assert.equal(recReroll.batch.pairs[0].state, "resolved");

    const duplicateCard = {
      id: "msg-dup",
      uuid: "ChatMessage.msg-dup",
      flags: { spycraft2: { mobOperationId: opId, shotsFired: 1 } }
    };
    const recDup = reconcileMobBatch(batch, { messages: [replacementCard, duplicateCard], combat });
    assert.equal(recDup.batch.pairs[0].state, "review-required");

    // 3d. Even after all pairs are resolved, an advance: true batch whose advancement has not yet completed
    // remains recoverable by inspectPendingMobBatch until advanceCompleted is persisted.
    const resolvedBatch = { ...recReroll.batch, advance: true, advanceCompleted: false };
    const combatAdvancePending = { ...combat, flags: { spycraft2: { mobAttack: resolvedBatch } } };
    const recAdvPending = inspectPendingMobBatch(combatAdvancePending, {
      messages: [supersededOrig, replacementCard],
      groupKey: "group-a"
    });
    assert.ok(recAdvPending);
    assert.equal(recAdvPending.unfinishedPairs.length, 0);
    assert.equal(recAdvPending.advancePending, true);

    const combatAdvanceDone = {
      ...combat,
      flags: { spycraft2: { mobAttack: { ...resolvedBatch, advanceCompleted: true } } }
    };
    assert.equal(
      inspectPendingMobBatch(combatAdvanceDone, {
        messages: [supersededOrig, replacementCard],
        groupKey: "group-a"
      }),
      null
    );

    // 3e. mobAttackBlocked stays unblocked for recovery when an interrupted batch exists even if no foes remain,
    // while ignorePending enforces new-attack prerequisites.
    const noFoesCombat = {
      ...combatAdvancePending,
      turns: [m1],
      combatants: Object.assign([m1], { get: id => (id === "c1" ? m1 : null) })
    };
    const groupA = { key: "group-a", name: "Guards", members: [m1] };
    assert.equal(mobAttackBlocked(noFoesCombat, groupA), "");
    assert.notEqual(mobAttackBlocked(noFoesCombat, groupA, { ignorePending: true }), "");

    // 3f. validateMobPair rejects an empty real tracked-ammo weapon (ammo: "12M2", shotsLoaded: 0).
    const emptyTrackedWpn = {
      id: "w-empty",
      type: "weapon",
      name: "Pistol",
      parent: m1.actor,
      update: async () => {},
      system: { equipped: true, carried: true, ammo: "12M2", shotsLoaded: 0, shotsSpare: 12 }
    };
    const emptyTrackedMember = {
      ...m1,
      actor: {
        ...m1.actor,
        items: Object.assign([emptyTrackedWpn], { get: id => (id === "w-empty" ? emptyTrackedWpn : null) })
      }
    };
    const emptyTrackedCombat = {
      ...combat,
      combatant: emptyTrackedMember,
      turns: [emptyTrackedMember, target],
      combatants: Object.assign([emptyTrackedMember, target], {
        get: id => (id === "c1" ? emptyTrackedMember : id === "t1" ? target : null)
      })
    };
    const emptyRes = validateMobPair(
      emptyTrackedCombat,
      batch,
      { ...batch.pairs[0], weaponId: "w-empty" },
      { allowOverBudget: true }
    );
    assert.equal(emptyRes.ok, false);

    // 4. finishMobAction persists the action-budget spend and mobActionReceipts in one atomic combatant.update call.
    const updates = [];
    const atomicActor = {
      id: "a-atomic",
      uuid: "Actor.a-atomic",
      name: "Guard Atomic",
      statuses: new Set(),
      hasPlayerOwner: false
    };
    const atomicCombatant = {
      id: "c-atomic",
      isOwner: true,
      actor: atomicActor,
      flags: { spycraft2: {} },
      async update(data) {
        updates.push(data);
        for (const [path, val] of Object.entries(data)) {
          const parts = path.split(".");
          let cur = atomicCombatant;
          for (let i = 0; i < parts.length - 1; i++) cur = cur[parts[i]] ??= {};
          cur[parts.at(-1)] = val;
        }
      }
    };
    const atomicCombat = {
      id: "cmb-atomic",
      started: true,
      round: 1,
      turn: 0,
      combatant: atomicCombatant,
      combatants: [atomicCombatant]
    };
    atomicCombatant.parent = atomicCombat;
    atomicActor.participatingCombat = atomicCombat;
    await finishMobAction(
      atomicCombatant,
      { flags: { spycraft2: { attackAction: "standard" } } },
      { operationId: "batch-atomic:0:c-atomic" }
    );
    assert.equal(updates.length, 1, "action spend and operation receipt must commit in one atomic update");
    assert.equal(updates[0]["flags.spycraft2.actions"].used, 1);
    assert.deepEqual(updates[0]["flags.spycraft2.mobActionReceipts"], {
      key: "1:0",
      ops: ["batch-atomic:0:c-atomic"]
    });
  } finally {
    globalThis.game = prevGame;
    globalThis.ui = prevUi;
  }
});
