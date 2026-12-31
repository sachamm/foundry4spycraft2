import test from "node:test";
import assert from "node:assert/strict";
import {
  batchDamageHits,
  evaluateQuickSneakAttack,
  redrawAttackForDamageCard,
  rollDamageBatch
} from "../module/apps/damage-application.mjs";
import { rollPipeline } from "../module/rules/roll-pipeline.mjs";
import { createMemoryJournalStore, OperationJournal } from "../module/services/operation-journal.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const copy = structuredClone;

function makeActor({ id, name, type = "npc", vitality = 40, wounds = 20, system = {}, items = [] }) {
  const actor = {
    id,
    uuid: `Actor.${id}`,
    name,
    type,
    isOwner: true,
    hasPlayerOwner: type === "agent",
    statuses: new Set(),
    effects: [],
    items,
    toObject() {
      return copy({ _id: this.id, name: this.name, type: this.type, system: this.system, flags: this.flags });
    },
    system: {
      vitality: { value: vitality, max: vitality },
      wounds: { value: wounds, max: wounds },
      defense: { total: 12 },
      damageReduction: { value: 0 },
      activeFeatNames: [],
      ...system
    },
    flags: { spycraft2: {} },
    getFlag(ns, key) {
      return this.flags?.[ns]?.[key];
    },
    async setFlag(ns, key, value) {
      this.flags[ns] ??= {};
      this.flags[ns][key] = copy(value);
      return this;
    },
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const parts = path.split(".");
        let cur = this;
        for (let i = 0; i < parts.length - 1; i++) {
          cur[parts[i]] ??= {};
          cur = cur[parts[i]];
        }
        const last = parts.at(-1);
        if (last.startsWith("-=")) delete cur[last.slice(2)];
        else if (last.startsWith("==")) cur[last.slice(2)] = copy(value);
        else cur[last] = copy(value);
      }
      return this;
    },
    testUserPermission: () => true
  };
  return actor;
}

function makeMessage(id, spycraft2Flags, { rolls = [] } = {}) {
  const msg = {
    id,
    uuid: `ChatMessage.${id}`,
    logged: true,
    author: { id: "gm-1" },
    rolls,
    flags: { spycraft2: copy(spycraft2Flags) },
    getFlag(ns, key) {
      return this.flags?.[ns]?.[key];
    },
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const parts = path.split(".");
        let cur = this;
        for (let i = 0; i < parts.length - 1; i++) {
          cur[parts[i]] ??= {};
          cur = cur[parts[i]];
        }
        const last = parts.at(-1);
        if (last.startsWith("-=")) delete cur[last.slice(2)];
        else if (last.startsWith("==")) cur[last.slice(2)] = copy(value);
        else cur[last] = copy(value);
      }
      return this;
    }
  };
  return msg;
}

function setupEnv({ attacker, target, weapon, messages = [] }) {
  const msgMap = new Map(messages.map(m => [m.id, m]));
  const actorMap = new Map([attacker, target].filter(Boolean).map(a => [a.uuid, a]));
  const redraws = [];
  const prior = {
    game: globalThis.game,
    ui: globalThis.ui,
    foundry: globalThis.foundry,
    fromUuidSync: globalThis.fromUuidSync,
    fromUuid: globalThis.fromUuid
  };
  const gmUser = { id: "gm-1", isGM: true, active: true };
  const users = [gmUser];
  const msgCollection = {
    get: id => msgMap.get(id) ?? null,
    values: () => msgMap.values(),
    [Symbol.iterator]: () => msgMap.values()
  };
  const journalData = { version: 1, seq: 0, order: 0, entries: {}, eventIndex: {} };
  globalThis.foundry = {
    utils: {
      randomID: () => `id${Math.random().toString(36).slice(2, 10)}`,
      escapeHTML
    }
  };
  globalThis.ui = {
    notifications: { warn: () => {}, info: () => {}, error: () => {} },
    chat: {
      element: { querySelector: () => ({}) },
      updateMessage: async msg => {
        redraws.push(msg.id);
      }
    }
  };
  globalThis.game = {
    user: gmUser,
    users: {
      activeGM: gmUser,
      get: id => users.find(u => u.id === id) ?? null,
      filter: fn => users.filter(fn),
      find: fn => users.find(fn),
      [Symbol.iterator]: () => users[Symbol.iterator]()
    },
    messages: msgCollection,
    actors: {
      get: id => actorMap.get(`Actor.${id}`) ?? null,
      values: () => actorMap.values(),
      [Symbol.iterator]: () => actorMap.values()
    },
    settings: {
      settings: new Set(["spycraft2.operationJournal"]),
      get: (ns, key) => (ns === "spycraft2" && key === "operationJournal" ? copy(journalData) : null),
      set: async (ns, key, val) => {
        if (ns === "spycraft2" && key === "operationJournal") {
          journalData.seq = val.seq;
          journalData.order = val.order;
          journalData.entries = copy(val.entries);
          journalData.eventIndex = copy(val.eventIndex);
        }
        return val;
      }
    },
    spycraft2: {
      journalLock: async fn => fn()
    }
  };
  globalThis.fromUuidSync = uuid => {
    if (!uuid) return null;
    if (actorMap.has(uuid)) return actorMap.get(uuid);
    if (weapon && uuid === weapon.uuid) return weapon;
    const id = String(uuid).replace(/^ChatMessage\./, "");
    return msgMap.get(id) ?? null;
  };
  globalThis.fromUuid = async uuid => globalThis.fromUuidSync(uuid);

  return {
    msgMap,
    redraws,
    journalData,
    addMessage: m => msgMap.set(m.id, m),
    cleanup: () => {
      globalThis.game = prior.game;
      globalThis.ui = prior.ui;
      globalThis.foundry = prior.foundry;
      globalThis.fromUuidSync = prior.fromUuidSync;
      globalThis.fromUuid = prior.fromUuid;
    }
  };
}

function getControlsFor(message, actor, user) {
  const check = message.flags.spycraft2;
  return rollPipeline.chatControls({
    checkKind: check.checkKind,
    message,
    check,
    actor,
    user
  });
}

test("#907: latest damage card of a 3-hit Burst shows Apply all (primary) and Undo all, while earlier hit cards do not", async () => {
  const attacker = makeActor({ id: "atk1", name: "Gunner", type: "npc" });
  const target = makeActor({ id: "tgt1", name: "Guard", type: "npc", vitality: 40 });
  const weapon = { id: "wpn1", uuid: "Actor.atk1.Item.wpn1", name: "SMG", type: "weapon", system: { damage: "1d8" } };
  const attackMsg = makeMessage("atk-907-1", {
    checkKind: "attack",
    actorUuid: attacker.uuid,
    weaponUuid: weapon.uuid,
    rawTotal: 22,
    effectiveTotal: 22,
    successConfirmed: true,
    attackContext: {
      operationId: "op-burst-907",
      ranged: true,
      fireAction: { action: "burst", label: "Burst" }
    },
    attackResolution: {
      hit: true,
      hits: 3,
      targetUuid: target.uuid,
      targetName: target.name,
      defense: 12
    }
  });
  const dmg1 = makeMessage(
    "dmg-907-1",
    {
      checkKind: "damage",
      actorUuid: attacker.uuid,
      effectiveTotal: 5,
      sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid, hitIndex: 1 }
    },
    { rolls: [{ total: 5 }] }
  );
  const dmg2 = makeMessage(
    "dmg-907-2",
    {
      checkKind: "damage",
      actorUuid: attacker.uuid,
      effectiveTotal: 6,
      sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid, hitIndex: 2 }
    },
    { rolls: [{ total: 6 }] }
  );
  const dmg3 = makeMessage(
    "dmg-907-3",
    {
      checkKind: "damage",
      actorUuid: attacker.uuid,
      effectiveTotal: 7,
      sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid, hitIndex: 3 }
    },
    { rolls: [{ total: 7 }] }
  );

  const env = setupEnv({ attacker, target, weapon, messages: [attackMsg, dmg1, dmg2, dmg3] });
  try {
    assert.equal(batchDamageHits(attackMsg, attackMsg.flags.spycraft2, globalThis.game.messages).length, 3);

    // Earlier damage cards (hit 1 & hit 2) must NOT show Apply all, and keep single-hit Apply as primary.
    const c1 = getControlsFor(dmg1, attacker, globalThis.game.user);
    assert.equal(
      c1.some(c => /Apply all/i.test(c.label)),
      false,
      "hit 1 must not show Apply all"
    );
    assert.equal(c1.find(c => c.key === "applyNamed")?.emphasis, "primary");

    const c2 = getControlsFor(dmg2, attacker, globalThis.game.user);
    assert.equal(
      c2.some(c => /Apply all/i.test(c.label)),
      false,
      "hit 2 must not show Apply all"
    );

    // Latest damage card (hit 3) MUST show Apply all 3 hits as primary, and demote single-hit Apply from primary.
    const c3 = getControlsFor(dmg3, attacker, globalThis.game.user);
    const applyAllOnDmg3 = c3.find(c => /Apply all 3 hits to Guard/i.test(c.label));
    assert.ok(
      applyAllOnDmg3,
      `expected 'Apply all 3 hits to Guard' on latest damage card, got: ${JSON.stringify(c3.map(c => c.label))}`
    );
    assert.equal(applyAllOnDmg3.emphasis, "primary");
    assert.notEqual(
      c3.find(c => c.key === "applyNamed")?.emphasis,
      "primary",
      "single-hit Apply on latest card should not compete as primary when Apply all is primary"
    );

    // Original attack card ALSO still offers Apply all 3 hits to Guard.
    const cAtk = getControlsFor(attackMsg, attacker, globalThis.game.user);
    const applyAllOnAtk = cAtk.find(c => /Apply all 3 hits to Guard/i.test(c.label));
    assert.ok(applyAllOnAtk, "original attack card must retain Apply all 3 hits");

    // Simulate all 3 hits applied -> both attack card and latest damage card offer Undo all hits for GC.
    for (const d of [dmg1, dmg2, dmg3]) {
      d.flags.spycraft2.damageAppliedBy = {
        [target.uuid]: { targetUuid: target.uuid, amount: d.flags.spycraft2.effectiveTotal }
      };
    }
    const c3Applied = getControlsFor(dmg3, attacker, globalThis.game.user);
    assert.ok(
      c3Applied.some(c => /Undo all hits/i.test(c.label)),
      `expected 'Undo all hits' on latest damage card once applied, got: ${JSON.stringify(c3Applied.map(c => c.label))}`
    );
    const c1Applied = getControlsFor(dmg1, attacker, globalThis.game.user);
    assert.equal(
      c1Applied.some(c => /Undo all hits/i.test(c.label)),
      false,
      "hit 1 must not show Undo all hits"
    );
  } finally {
    env.cleanup();
  }
});

test("#907: pressing Apply all from latest damage card uses the same batch journal operation ID and deduplicates against attack card", async () => {
  const attacker = makeActor({ id: "atk4", name: "Gunner", type: "npc" });
  const target = makeActor({
    id: "tgt4",
    name: "Guard",
    type: "agent",
    vitality: 40,
    wounds: 20,
    system: {
      vitality: { value: 40, max: 40 },
      wounds: { value: 20, max: 20 },
      defense: { total: 12 },
      damageReduction: { value: 0 },
      activeFeatNames: []
    }
  });
  const weapon = { id: "wpn4", uuid: "Actor.atk4.Item.wpn4", name: "SMG", type: "weapon", system: { damage: "1d8" } };
  const attackMsg = makeMessage("atk-907-dedupe", {
    checkKind: "attack",
    actorUuid: attacker.uuid,
    weaponUuid: weapon.uuid,
    rawTotal: 22,
    effectiveTotal: 22,
    successConfirmed: true,
    attackContext: {
      operationId: "op-burst-dedupe-907",
      ranged: true,
      fireAction: { action: "burst", label: "Burst" }
    },
    attackResolution: {
      hit: true,
      hits: 2,
      targetUuid: target.uuid,
      targetName: target.name,
      defense: 12
    }
  });
  const dmg1 = makeMessage(
    "dmg-907-d1",
    {
      checkKind: "damage",
      actorUuid: attacker.uuid,
      effectiveTotal: 4,
      sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid, hitIndex: 1 }
    },
    { rolls: [{ total: 4 }] }
  );
  const dmg2 = makeMessage(
    "dmg-907-d2",
    {
      checkKind: "damage",
      actorUuid: attacker.uuid,
      effectiveTotal: 5,
      sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid, hitIndex: 2 }
    },
    { rolls: [{ total: 5 }] }
  );

  const env = setupEnv({ attacker, target, weapon, messages: [attackMsg, dmg1, dmg2] });
  const priorChatMessage = globalThis.ChatMessage;
  globalThis.ChatMessage = {
    create: async data => {
      const created = makeMessage(`report-${env.msgMap.size + 1}`, data?.flags?.spycraft2 ?? {});
      env.addMessage(created);
      return created;
    },
    getSpeaker: () => ({})
  };
  try {
    const cDmg2 = getControlsFor(dmg2, attacker, globalThis.game.user);
    const applyAllDmg2 = cDmg2.find(c => /Apply all 2 hits to Guard/i.test(c.label));
    assert.ok(applyAllDmg2, "latest damage card must expose Apply all 2 hits");

    // Capture attack card's stale Apply all handler BEFORE pressing on dmg2 (simulates double-press across cards).
    const cAtkBefore = getControlsFor(attackMsg, attacker, globalThis.game.user);
    const applyAllAtkStale = cAtkBefore.find(c => /Apply all 2 hits to Guard/i.test(c.label));
    assert.ok(applyAllAtkStale, "attack card must expose Apply all 2 hits");

    const first = await applyAllDmg2.run();
    assert.equal(first.status, "complete", `expected complete, got ${JSON.stringify(first)}`);
    assert.equal(target.system.vitality.value, 31, "both hits (4 + 5) applied once: 40 - 9 = 31");

    const batchEntries = Object.values(env.journalData.entries).filter(e => e.kind === "burstAutofireApplyBatch");
    assert.equal(batchEntries.length, 1);
    assert.equal(batchEntries[0].operationId, "op-burst-dedupe-907:fireBatch:apply");

    // Pressing the stale Apply all handler from the attack card hits the exact same batch operation ID and deduplicates.
    const second = await applyAllAtkStale.run();
    assert.equal(second.status, "deduplicated");
    assert.equal(target.system.vitality.value, 31, "stale second press from attack card must not double-apply");
  } finally {
    globalThis.ChatMessage = priorChatMessage;
    env.cleanup();
  }
});

test("#907: redrawAttackForDamageCard refreshes both the source attack card and sibling latest damage card", async () => {
  const attacker = makeActor({ id: "atk2", name: "Gunner", type: "npc" });
  const target = makeActor({ id: "tgt2", name: "Guard", type: "npc" });
  const attackMsg = makeMessage("atk-907-redraw", {
    checkKind: "attack",
    actorUuid: attacker.uuid,
    successConfirmed: true,
    attackResolution: { hit: true, hits: 3, targetUuid: target.uuid, defense: 12 }
  });
  const dmg1 = makeMessage("dmg-907-r1", {
    checkKind: "damage",
    actorUuid: attacker.uuid,
    effectiveTotal: 5,
    sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid, hitIndex: 1 }
  });
  const dmg2 = makeMessage("dmg-907-r2", {
    checkKind: "damage",
    actorUuid: attacker.uuid,
    effectiveTotal: 6,
    sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid, hitIndex: 2 }
  });
  const dmg3 = makeMessage("dmg-907-r3", {
    checkKind: "damage",
    actorUuid: attacker.uuid,
    effectiveTotal: 7,
    sourceAttack: { uuid: attackMsg.uuid, targetUuid: target.uuid, hitIndex: 3 }
  });

  const env = setupEnv({ attacker, target, messages: [attackMsg, dmg1, dmg2, dmg3] });
  try {
    // Updating hit 1 (e.g. single-hit apply or undo) must redraw the attack card AND hit 3 (latest card).
    const triggered = redrawAttackForDamageCard(dmg1, { flags: { spycraft2: { damageAppliedBy: {} } } });
    assert.equal(triggered, true);
    await new Promise(resolve => queueMicrotask(resolve));
    assert.ok(env.redraws.includes("atk-907-redraw"), "must redraw source attack card");
    assert.ok(env.redraws.includes("dmg-907-r3"), "must redraw latest damage card so Apply all count stays fresh");
  } finally {
    env.cleanup();
  }
});

test("#907: evaluateQuickSneakAttack skips dialog for ineligible targets on multi-hit Burst and evaluates Burst/Two-Shot Burst hit 1 cleanly", () => {
  const sneakAttacker = {
    type: "agent",
    system: {
      cqbRange: 30,
      classLevels: { scout: 8 },
      activeFeatNames: []
    }
  };
  const smg = {
    type: "weapon",
    system: {
      proficiency: "submachineGun",
      damage: "1d8",
      qualities: "",
      range: 40
    }
  };
  const ordinaryTarget = {
    id: "t-ord",
    uuid: "Actor.t-ord",
    type: "npc",
    isOwner: true,
    hasPlayerOwner: false,
    system: {},
    testUserPermission: () => true
  };

  // 1. Ineligible target (not flanked, helpless, or vulnerable) on a 3-hit Burst: must NOT open dialog!
  const burstCheckIneligible = {
    successConfirmed: true,
    attackContext: {
      ranged: true,
      distanceFeet: 20,
      targetFlanked: false,
      targetHelpless: false,
      targetVulnerable: false,
      targetFlatFooted: false,
      targetVitalsConfirmed: true,
      fireAction: { action: "burst" }
    },
    attackResolution: { hit: true, hits: 3, targetUuid: ordinaryTarget.uuid }
  };
  const resIneligible = evaluateQuickSneakAttack({
    attacker: sneakAttacker,
    weapon: smg,
    target: ordinaryTarget,
    sourceCheck: burstCheckIneligible,
    viewerIsGM: true
  });
  assert.equal(resIneligible.include, false);
  assert.equal(resIneligible.openDialog, false, "ineligible target on multi-hit Burst must not open damage dialog");

  // 2. Burst hit 1 (hitIndex: 1) on an eligible target: must evaluate cleanly without forcing dialog!
  const burstCheckEligible = {
    successConfirmed: true,
    attackContext: {
      ranged: true,
      distanceFeet: 20,
      targetFlanked: true,
      targetVitalsConfirmed: true,
      fireAction: { action: "burst" }
    },
    attackResolution: { hit: true, hits: 3, targetUuid: ordinaryTarget.uuid }
  };
  const resBurstHit1 = evaluateQuickSneakAttack({
    attacker: sneakAttacker,
    weapon: smg,
    target: ordinaryTarget,
    sourceCheck: burstCheckEligible,
    viewerIsGM: true,
    hitIndex: 1
  });
  assert.equal(resBurstHit1.openDialog, false, "Burst hit 1 must not open dialog solely because resolution.hits > 1");
  assert.equal(resBurstHit1.include, true, "Burst hit 1 on eligible target must include sneak attack");

  // 3. Two-Shot Burst hit 1 (hitIndex: 1) on an eligible target: also evaluates cleanly!
  const twoShotCheck = {
    ...burstCheckEligible,
    attackContext: { ...burstCheckEligible.attackContext, fireAction: { action: "twoShotBurst" } },
    attackResolution: { hit: true, hits: 2, targetUuid: ordinaryTarget.uuid }
  };
  const resTwoShotHit1 = evaluateQuickSneakAttack({
    attacker: sneakAttacker,
    weapon: smg,
    target: ordinaryTarget,
    sourceCheck: twoShotCheck,
    viewerIsGM: true,
    hitIndex: 1
  });
  assert.equal(resTwoShotHit1.openDialog, false);
  assert.equal(resTwoShotHit1.include, true);

  // 4. Burst hit 2+ returns include: false, openDialog: false; multiple attackBonusHits still open dialog.
  const resBurstHit2 = evaluateQuickSneakAttack({
    attacker: sneakAttacker,
    weapon: smg,
    target: ordinaryTarget,
    sourceCheck: burstCheckEligible,
    viewerIsGM: true,
    hitIndex: 2
  });
  assert.equal(resBurstHit2.include, false);
  assert.equal(resBurstHit2.openDialog, false);

  const resMultiBonus = evaluateQuickSneakAttack({
    attacker: sneakAttacker,
    weapon: smg,
    target: ordinaryTarget,
    sourceCheck: burstCheckEligible,
    attackBonusHits: [{ id: "a" }, { id: "b" }],
    viewerIsGM: true,
    hitIndex: 1
  });
  assert.equal(resMultiBonus.openDialog, true);
  assert.equal(resMultiBonus.focusField, "attackDamageSourceUuid");
});

test("#907: rollDamageBatch passes hitIndex: 1 on Shift-click so an ineligible Burst target stays quick: true", async () => {
  const rollCalls = [];
  const attacker = makeActor({
    id: "atk3",
    name: "Assassin",
    type: "agent",
    system: { cqbRange: 30, classLevels: { scout: 8 } }
  });
  attacker.rollDamage = async (_weapon, options) => {
    rollCalls.push(copy(options));
    const idx = options.sourceAttack?.hitIndex ?? rollCalls.length;
    return makeMessage(`dmg-batch-${idx}`, {
      checkKind: "damage",
      actorUuid: attacker.uuid,
      effectiveTotal: 5,
      sourceAttack: options.sourceAttack
    });
  };
  const target = makeActor({ id: "tgt3", name: "Guard", type: "npc" });
  const weapon = {
    id: "wpn3",
    uuid: "Actor.atk3.Item.wpn3",
    name: "SMG",
    type: "weapon",
    system: { proficiency: "submachineGun", damage: "1d8", qualities: "", range: 40 }
  };
  const attackMsg = makeMessage(
    "atk-907-batch",
    {
      checkKind: "attack",
      actorUuid: attacker.uuid,
      weaponUuid: weapon.uuid,
      effectiveTotal: 22,
      successConfirmed: true,
      attackContext: {
        operationId: "op-burst-quick-907",
        ranged: true,
        distanceFeet: 20,
        targetFlanked: false,
        targetHelpless: false,
        targetVulnerable: false,
        targetFlatFooted: false,
        fireAction: { action: "burst" }
      },
      attackResolution: { hit: true, hits: 3, targetUuid: target.uuid, defense: 12 }
    },
    { rolls: [{ total: 22 }] }
  );

  const env = setupEnv({ attacker, target, weapon, messages: [attackMsg] });
  try {
    const journal = new OperationJournal({ store: createMemoryJournalStore() });
    await rollDamageBatch(attackMsg, attacker, weapon, {
      count: 3,
      event: { shiftKey: true },
      viewerIsGM: true,
      journal
    });
    assert.equal(rollCalls.length, 3);
    assert.equal(rollCalls[0].quick, true, "hit 1 against ineligible Burst target must stay quick (no dialog)");
    assert.equal(rollCalls[0].includeSneakAttack, false);
    assert.equal(rollCalls[1].quick, true);
    assert.equal(rollCalls[2].quick, true);
  } finally {
    env.cleanup();
  }
});

test("#874: only the lead GC can review an unmatched Burst Undo on its own damage card", () => {
  const attacker = makeActor({ id: "attacker874", name: "Gunner", type: "npc" });
  const target = makeActor({ id: "other874", name: "Guard", type: "npc" });
  const card = makeMessage(
    "hit874",
    { checkKind: "damage", actorUuid: attacker.uuid, effectiveTotal: 6, sourceAttack: { hitIndex: 2 } },
    { rolls: [{ total: 6 }] }
  );
  const env = setupEnv({ attacker, target, messages: [card] });
  try {
    const row = {
      kind: "burstAutofireApplyHit",
      operationId: "old",
      state: "needsReview",
      unmatchedHit: true,
      damageMessageId: card.id,
      hitIndex: 2
    };
    env.journalData.entries.old = row;
    const hasReview = user => getControlsFor(card, attacker, user).some(c => c.label === "Review Undo for hit 2");
    assert.equal(hasReview(globalThis.game.user), true);
    assert.equal(hasReview({ id: "player", isGM: false }), false);
    row.damageMessageId = "another";
    assert.equal(hasReview(globalThis.game.user), false);
  } finally {
    env.cleanup();
  }
});
