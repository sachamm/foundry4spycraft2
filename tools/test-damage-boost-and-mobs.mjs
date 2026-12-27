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
  inspectPendingMobBatch,
  reconcileMobBatch,
  validateMobPair
} from "../module/apps/gc/console-turn.mjs";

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
  m1.flags = {};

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
