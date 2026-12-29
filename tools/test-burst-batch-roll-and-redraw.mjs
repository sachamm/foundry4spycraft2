import test from "node:test";
import assert from "node:assert/strict";

import {
  OPERATION_STATES,
  OPERATION_JOURNAL_SETTING,
  OperationJournal,
  createMemoryJournalStore,
  createWorldJournalStore
} from "../module/services/operation-journal.mjs";
import {
  rollDamageBatch,
  applyJournaledHitBatch,
  redrawAttackForDamageCard
} from "../module/apps/damage-application.mjs";
import { fakeActor, fakeChatMessage, fakeItem } from "./lib/fake-foundry.mjs";

function makeSharedWorld() {
  const state = { setting: { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} } };
  const messagesMap = new Map();
  const messages = {
    get: id => messagesMap.get(id),
    set: (id, msg) => messagesMap.set(id, msg),
    [Symbol.iterator]: () => messagesMap.values()
  };
  const world = {
    user: { id: "gm-1", isGM: true, active: true },
    users: Object.assign([{ id: "gm-1", isGM: true, active: true }], {
      activeGM: { id: "gm-1", isGM: true, active: true },
      get: () => ({ id: "gm-1", isGM: true, active: true })
    }),
    actors: new Map(),
    messages,
    settings: {
      settings: new Map([[`spycraft2.${OPERATION_JOURNAL_SETTING}`, {}]]),
      get: () => structuredClone(state.setting),
      set: async (_ns, _key, value) => {
        state.setting = structuredClone(value);
      }
    }
  };
  return { world, state };
}

async function withGlobals(overrides, fn) {
  const prev = new Map();
  for (const [key, value] of Object.entries(overrides)) {
    prev.set(key, Object.hasOwn(globalThis, key) ? globalThis[key] : undefined);
    globalThis[key] = value;
  }
  try {
    return await fn();
  } finally {
    for (const [key, value] of prev.entries()) {
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
    }
  }
}

test("#869: document test doubles refuse structuredClone just like real Foundry documents", () => {
  assert.throws(() => structuredClone(fakeChatMessage({ id: "m1" })), { name: "DataCloneError" });
  assert.throws(() => structuredClone(fakeActor({ id: "a1", name: "Agent" })), { name: "DataCloneError" });
  assert.throws(() => structuredClone(fakeItem({ id: "i1", name: "SMG" })), { name: "DataCloneError" });
});

test("#869: rollDamageBatch rolls all remaining hits in one press with non-cloneable ChatMessage doubles and ends complete", async () => {
  const { world, state } = makeSharedWorld();
  const journal = new OperationJournal({
    store: createWorldJournalStore(world),
    world: () => world,
    requireLeadGC: true
  });

  const rolledHitIndices = [];
  const attacker = fakeActor({
    id: "atk-869",
    name: "Agent",
    type: "agent",
    isOwner: true,
    system: { activeFeatNames: [] },
    rollDamage: async (_weapon, opts) => {
      const idx = opts.sourceAttack.hitIndex;
      rolledHitIndices.push(idx);
      const card = fakeChatMessage({
        id: `dmg-869-${idx}`,
        flags: {
          spycraft2: {
            checkKind: "damage",
            effectiveTotal: 8 + idx,
            sourceAttack: structuredClone(opts.sourceAttack)
          }
        }
      });
      world.messages.set(card.id, card);
      return card;
    }
  });
  const weapon = fakeItem({ id: "wpn-869", name: "SMG", system: { traits: [], qualities: [] } });
  const attackMsg = fakeChatMessage({
    id: "atk-msg-869",
    flags: {
      spycraft2: {
        checkKind: "attack",
        effectiveTotal: 28,
        rawTotal: 28,
        weaponProficiency: "handgun",
        attackContext: {
          operationId: "atk-op-869",
          revision: 1,
          fireAction: { action: "autofire", volleys: 1, shots: 3, error: 2 }
        },
        attackResolution: {
          total: 28,
          defense: 12,
          hit: true,
          hits: 3
        }
      }
    }
  });
  world.messages.set(attackMsg.id, attackMsg);

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    await withGlobals({ game: world }, async () => {
      const res = await rollDamageBatch(attackMsg, attacker, weapon, { journal, viewerIsGM: true });
      assert.equal(res.status, OPERATION_STATES.COMPLETE);
      assert.deepEqual(rolledHitIndices, [1, 2, 3]);
      assert.equal(res.rolledCards.length, 3);
      assert.equal(res.perHitOperations.length, 3);
      assert.equal(state.setting.entries[res.batchOperationId].state, OPERATION_STATES.COMPLETE);
      for (const op of res.perHitOperations) {
        assert.equal(state.setting.entries[op.operationId].state, OPERATION_STATES.COMPLETE);
      }
    });
  } finally {
    console.warn = origWarn;
  }
  assert.equal(
    warnings.some(w => w.includes("non-cloneable")),
    false,
    "rollDamageBatch must return only plain data to OperationJournal"
  );
});

test("#869: rollDamageBatch finishes remaining hits from already-interrupted older-world roll entries without re-rolling existing cards", async () => {
  const { world, state } = makeSharedWorld();
  const baseBatchId = "atk-old-869:fireBatch:roll";

  // Simulate an older world where hit 1 and hit 2 posted cards, then failed DataCloneError and left
  // both the original parent and first resume parent + child entries in `interrupted`.
  state.setting.entries[baseBatchId] = {
    operationId: baseBatchId,
    revision: 3,
    eventId: `${baseBatchId}:start:1`,
    kind: "burstAutofireBatch",
    writer: "gm-1",
    state: OPERATION_STATES.INTERRUPTED,
    dependencies: [],
    receipts: [],
    workStarted: true,
    workCompleted: false,
    createdAt: 1,
    updatedAt: 2
  };
  state.setting.entries[`${baseBatchId}:hit:1`] = {
    operationId: `${baseBatchId}:hit:1`,
    revision: 3,
    eventId: `${baseBatchId}:hit:1`,
    parentId: baseBatchId,
    kind: "burstAutofireHit",
    writer: "gm-1",
    state: OPERATION_STATES.INTERRUPTED,
    dependencies: [],
    receipts: [{ stepId: "roll-hit-1", status: "complete", at: 2 }],
    workStarted: true,
    workCompleted: true,
    createdAt: 1,
    updatedAt: 2
  };
  state.setting.entries[`${baseBatchId}:resume:2`] = {
    operationId: `${baseBatchId}:resume:2`,
    revision: 3,
    eventId: `${baseBatchId}:resume:2:start:2`,
    kind: "burstAutofireBatch",
    writer: "gm-1",
    state: OPERATION_STATES.INTERRUPTED,
    dependencies: [],
    receipts: [],
    workStarted: true,
    workCompleted: false,
    createdAt: 3,
    updatedAt: 4
  };
  state.setting.entries[`${baseBatchId}:hit:2`] = {
    operationId: `${baseBatchId}:hit:2`,
    revision: 3,
    eventId: `${baseBatchId}:hit:2`,
    parentId: `${baseBatchId}:resume:2`,
    kind: "burstAutofireHit",
    writer: "gm-1",
    state: OPERATION_STATES.INTERRUPTED,
    dependencies: [],
    receipts: [{ stepId: "roll-hit-2", status: "complete", at: 4 }],
    workStarted: true,
    workCompleted: true,
    createdAt: 3,
    updatedAt: 4
  };

  const attackMsg = fakeChatMessage({
    id: "atk-old-msg",
    flags: {
      spycraft2: {
        checkKind: "attack",
        effectiveTotal: 30,
        rawTotal: 30,
        weaponProficiency: "handgun",
        attackContext: {
          operationId: "atk-old-869",
          revision: 1,
          fireAction: { action: "autofire", volleys: 1, shots: 3, error: 2 }
        },
        attackResolution: { total: 30, defense: 12, hit: true, hits: 3 }
      }
    }
  });
  world.messages.set(attackMsg.id, attackMsg);
  for (const idx of [1, 2]) {
    const existingCard = fakeChatMessage({
      id: `dmg-old-${idx}`,
      flags: {
        spycraft2: {
          checkKind: "damage",
          effectiveTotal: 10,
          sourceAttack: { uuid: attackMsg.uuid, hitIndex: idx }
        }
      }
    });
    world.messages.set(existingCard.id, existingCard);
  }

  const rolledHitIndices = [];
  const attacker = fakeActor({
    id: "atk-old-actor",
    name: "Agent",
    type: "agent",
    isOwner: true,
    system: { activeFeatNames: [] },
    rollDamage: async (_weapon, opts) => {
      const idx = opts.sourceAttack.hitIndex;
      rolledHitIndices.push(idx);
      const card = fakeChatMessage({
        id: `dmg-old-${idx}`,
        flags: {
          spycraft2: {
            checkKind: "damage",
            effectiveTotal: 12,
            sourceAttack: structuredClone(opts.sourceAttack)
          }
        }
      });
      world.messages.set(card.id, card);
      return card;
    }
  });
  const weapon = fakeItem({ id: "wpn-old", name: "SMG", system: { traits: [], qualities: [] } });
  const journal = new OperationJournal({
    store: createWorldJournalStore(world),
    world: () => world,
    requireLeadGC: true
  });

  await withGlobals({ game: world }, async () => {
    const res = await rollDamageBatch(attackMsg, attacker, weapon, { journal, viewerIsGM: true });
    assert.equal(res.status, OPERATION_STATES.COMPLETE);
    assert.deepEqual(rolledHitIndices, [3], "must finish only hit 3 and never re-roll hits 1 or 2");
    assert.equal(res.rolledCards.length, 1);
    assert.equal(state.setting.entries[res.batchOperationId].state, OPERATION_STATES.COMPLETE);
    assert.equal(state.setting.entries[`${baseBatchId}:hit:3`].state, OPERATION_STATES.COMPLETE);
  });
});

test("#869: applyJournaledHitBatch and OperationJournal never fail with DataCloneError when applyHit or work returns a live document", async () => {
  const memStore = createMemoryJournalStore();
  const journal = new OperationJournal({ store: memStore });
  const card = fakeChatMessage({ id: "dmg-live-1", flags: { spycraft2: { checkKind: "damage" } } });

  const warnings = [];
  const origWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const applied = await applyJournaledHitBatch([{ card, hitIndex: 1, damage: 10, damageMessageId: card.id }], {
      journal,
      attackKey: "atk-apply-live",
      applyHit: async () => fakeChatMessage({ id: "save-card-1", content: "Damage save" })
    });
    assert.equal(applied.status, OPERATION_STATES.COMPLETE);
    assert.equal(applied.results[0].result.id, "save-card-1");
    assert.equal(
      warnings.some(w => w.includes("non-cloneable")),
      false,
      "applyJournaledHitBatch must return only plain data to OperationJournal"
    );

    // Safety net: even if a direct caller returns a live document, OperationJournal drops it with a warning
    // and marks the operation complete rather than interrupted.
    const direct = await journal.execute({
      operationId: "op-non-cloneable-direct",
      eventId: "evt-non-cloneable-direct",
      kind: "operation",
      work: async () => fakeActor({ id: "actor-live", name: "Live Actor" })
    });
    assert.equal(direct.status, OPERATION_STATES.COMPLETE);
    assert.equal(direct.result, null);
    assert.equal(
      warnings.some(w => w.includes("non-cloneable")),
      true
    );
  } finally {
    console.warn = origWarn;
  }
});

test("#869: redrawAttackForDamageCard redraws only the affected drawn attack card on apply, Undo all, single-hit Undo, create, and delete", async () => {
  const attackA = fakeChatMessage({
    id: "atk-A",
    logged: true,
    flags: { spycraft2: { checkKind: "attack" } }
  });
  const attackB = fakeChatMessage({
    id: "atk-B",
    logged: true,
    flags: { spycraft2: { checkKind: "attack" } }
  });
  const undrawnOldAttack = fakeChatMessage({
    id: "atk-old",
    logged: false,
    flags: { spycraft2: { checkKind: "attack" } }
  });
  const dmg1 = fakeChatMessage({
    id: "dmg-A1",
    flags: { spycraft2: { checkKind: "damage", sourceAttack: { uuid: attackA.uuid, hitIndex: 1 } } }
  });
  const dmg2 = fakeChatMessage({
    id: "dmg-A2",
    flags: { spycraft2: { checkKind: "damage", sourceAttack: { uuid: attackA.uuid, hitIndex: 2 } } }
  });
  const dmgOld = fakeChatMessage({
    id: "dmg-old-1",
    flags: { spycraft2: { checkKind: "damage", sourceAttack: { uuid: undrawnOldAttack.uuid, hitIndex: 1 } } }
  });

  const messages = new Map([
    [attackA.id, attackA],
    [attackB.id, attackB],
    [undrawnOldAttack.id, undrawnOldAttack],
    [dmg1.id, dmg1],
    [dmg2.id, dmg2],
    [dmgOld.id, dmgOld]
  ]);
  const drawnIds = new Set([attackA.id, attackB.id]);
  const redrawn = [];
  const ui = {
    chat: {
      element: {
        querySelector: sel => {
          const match = /data-message-id="([^"]+)"/.exec(sel);
          return match && drawnIds.has(match[1]) ? {} : null;
        }
      },
      updateMessage: msg => {
        redrawn.push(msg.id);
        return Promise.resolve();
      }
    }
  };

  await withGlobals({ game: { messages }, ui }, async () => {
    // 1. Batch apply updates both damage cards in one turn -> attackA redrawn ONCE (coalesced), attackB untouched.
    assert.equal(redrawAttackForDamageCard(dmg1, { flags: { spycraft2: { appliedDamage: {} } } }), true);
    assert.equal(redrawAttackForDamageCard(dmg2, { flags: { spycraft2: { appliedDamage: {} } } }), false);
    await new Promise(resolve => queueMicrotask(resolve));
    assert.deepEqual(redrawn, [attackA.id]);

    // 2. Undo all hits removes appliedDamage on both cards -> attackA redrawn ONCE, attackB untouched.
    redrawn.length = 0;
    assert.equal(redrawAttackForDamageCard(dmg1, { flags: { spycraft2: { "-=appliedDamage": null } } }), true);
    assert.equal(redrawAttackForDamageCard(dmg2, { flags: { spycraft2: { "-=appliedDamage": null } } }), false);
    await new Promise(resolve => queueMicrotask(resolve));
    assert.deepEqual(redrawn, [attackA.id]);

    // 3. Single-hit Undo updates one card -> attackA redrawn.
    redrawn.length = 0;
    assert.equal(redrawAttackForDamageCard(dmg2, { flags: { spycraft2: { resolved: false } } }), true);
    await new Promise(resolve => queueMicrotask(resolve));
    assert.deepEqual(redrawn, [attackA.id]);

    // 4. Unrelated update does not redraw.
    redrawn.length = 0;
    assert.equal(redrawAttackForDamageCard(dmg1, { content: "edited" }), false);
    await new Promise(resolve => queueMicrotask(resolve));
    assert.deepEqual(redrawn, []);

    // 5. Undrawn old attack card is never re-posted to the log.
    redrawn.length = 0;
    redrawAttackForDamageCard(dmgOld, { flags: { spycraft2: { appliedDamage: {} } } });
    await new Promise(resolve => queueMicrotask(resolve));
    assert.deepEqual(redrawn, []);

    // 6. Delete damage card redraws only attackA.
    redrawn.length = 0;
    assert.equal(redrawAttackForDamageCard(dmg1), true);
    await new Promise(resolve => queueMicrotask(resolve));
    assert.deepEqual(redrawn, [attackA.id]);
  });
});
