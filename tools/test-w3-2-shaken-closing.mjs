import { keyOf } from "../module/i18n.mjs";
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import { ActorOutcomes } from "../module/documents/actor/outcomes.mjs";
import { Refusal } from "../module/error-notices.mjs";
import assert from "node:assert/strict";

await import("../module/rolls/index.mjs");
await import("../module/apps/actor-workflows.mjs");
const { quickBoost, rollBindingOf, validateRollBoostEligibility, linkedUndoNote, nextCardStep } =
  await import("../module/apps/chat-controls.mjs");
const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
const { happyMark } = await import("../module/rules/narration.mjs");
const { paidBoostSurcharge, boostPaymentQuote } = await import("../module/rules/boost-payments.mjs");
const { actionDieBenefitQuote } = await import("../module/rules/benefit-payments.mjs");
const { visibleModifierPills, mayExplain } = await import("../module/rolls/chat-breakdown.mjs");

function makeAgent({
  dice = 4,
  die = 4,
  shakenGrade = 0,
  coreClassIds = [],
  payments = {},
  bonusActionDice = {}
} = {}) {
  const system = {
    classLevels: {},
    activeFeatNames: [],
    coreClassIds,
    actionDice: { value: dice, die },
    bonusActionDice,
    worldTime: 0,
    conditionContext: shakenGrade ? { shakenGrade } : {}
  };
  return {
    type: "agent",
    uuid: "Actor.agent1",
    name: "Rook",
    isOwner: true,
    usagePeriods: { session: "s1", scene: "sc1" },
    flags: { spycraft2: { actionDiePayments: payments } },
    system,
    actionDiceFundingSystem: system,
    limitedUseStatus: []
  };
}

function makeMessage(check = {}, overrides = {}) {
  return {
    id: "m1",
    uuid: "ChatMessage.m1",
    isAuthor: true,
    blind: false,
    visible: true,
    isContentVisible: true,
    flags: {
      spycraft2: {
        actorUuid: "Actor.agent1",
        rawTotal: 14,
        checkKind: "skill",
        checkMethod: "roll",
        ...check
      }
    },
    ...overrides
  };
}

test("W3.2(a): dynamic Shaken I–IV 1-click boost pricing, doubled-die display, and surcharge-once semantics", () => {
  const prevGame = globalThis.game;
  globalThis.game = { user: { id: "u1", isGM: false }, combat: null, actors: [] };
  try {
    const msg = makeMessage();

    // Shaken I: +0 surcharge
    const s1 = makeAgent({ dice: 1, shakenGrade: 1 });
    const q1 = quickBoost(s1, msg.flags.spycraft2, msg);
    assert.equal(q1.affordable, true);
    assert.equal(q1.cost, 1);
    assert.equal(q1.surcharge, 0);
    assert.equal(q1.label, "Spend 1 action die (+1d4)");

    // Shaken II: +1 surcharge (affordable with 2 dice, disabled with 1 die)
    const s2 = makeAgent({ dice: 2, shakenGrade: 2 });
    const q2 = quickBoost(s2, msg.flags.spycraft2, msg);
    assert.equal(q2.affordable, true);
    assert.equal(q2.cost, 2);
    assert.equal(q2.surcharge, 1);
    assert.equal(q2.label, "Spend 2 action dice (+1d4), Shaken II +1");

    const s2Low = makeAgent({ dice: 1, shakenGrade: 2 });
    const q2Low = quickBoost(s2Low, msg.flags.spycraft2, msg);
    assert.equal(q2Low.affordable, false);
    assert.match(q2Low.disabled, /Need 2 action dice \(Shaken II \+1\), only 1 left/);

    // Shaken III: +2 surcharge
    const s3 = makeAgent({ dice: 3, shakenGrade: 3 });
    const q3 = quickBoost(s3, msg.flags.spycraft2, msg);
    assert.equal(q3.affordable, true);
    assert.equal(q3.cost, 3);
    assert.equal(q3.surcharge, 2);
    assert.equal(q3.label, "Spend 3 action dice (+1d4), Shaken III +2");

    // Shaken IV: barred
    const s4 = makeAgent({ dice: 5, shakenGrade: 4 });
    const q4 = quickBoost(s4, msg.flags.spycraft2, msg);
    assert.equal(q4.affordable, false);
    assert.equal(q4.blocked, true);
    assert.match(q4.disabled, /Shaken IV/);

    // Doubled-die ability (Soldier attack) under Shaken II: rolls 2 dice, pays 2 (1 base + 1 surcharge, surcharge unrolled)
    const soldier = makeAgent({ dice: 2, die: 6, shakenGrade: 2, coreClassIds: ["soldier"] });
    const attackMsg = makeMessage({ checkKind: "attack" });
    const qSoldier = quickBoost(soldier, attackMsg.flags.spycraft2, attackMsg);
    assert.equal(qSoldier.rolls, 2);
    assert.equal(qSoldier.cost, 2);
    assert.equal(qSoldier.label, "Spend 2 action dice (+2d6), Shaken II +1");

    // Surcharge charged once per benefit: second boost on same roll pays only 1 die
    const s2Paid = makeAgent({
      dice: 1,
      shakenGrade: 2,
      payments: {
        pay1: {
          id: "pay1",
          actorUuid: "Actor.agent1",
          messageUuid: "ChatMessage.m1",
          state: "spent",
          count: 2,
          details: { benefit: "checkBoost", rollId: "roll-0", boostCount: 1, surcharge: 1 },
          allocations: [
            { bonusPoolId: "", count: 1, scope: "boost" },
            { bonusPoolId: "", count: 1, scope: "surcharge" }
          ]
        }
      }
    });
    const qSecond = quickBoost(s2Paid, msg.flags.spycraft2, msg);
    assert.equal(qSecond.affordable, true);
    assert.equal(qSecond.cost, 1);
    assert.equal(qSecond.surcharge, 0);
    assert.equal(qSecond.label, "Spend 1 action die (+1d4)");

    // 0 action dice: disabled with reason, never an "override at 0 dice"
    const empty = makeAgent({ dice: 0 });
    const controls = rollPipeline.chatControls({
      message: msg,
      check: msg.flags.spycraft2,
      actor: empty,
      user: globalThis.game.user,
      checkKind: "skill"
    });
    const quickCtrl = controls.find(c => c.id === "quickBoostControl");
    assert.ok(quickCtrl?.disabled, "0-dice quick boost must be disabled with reason");
    assert.match(quickCtrl.disabled, /No action dice left/);
    assert.equal(
      controls.some(c => c.id === "boostControl"),
      false,
      "must not offer an enabled Spend action dice override at 0 dice when no bonus pool exists"
    );
  } finally {
    globalThis.game = prevGame;
  }
});

test("W3.2(a): multi-roll card binding and immediate pre-charge revalidation", () => {
  const prevGame = globalThis.game;
  globalThis.game = { user: { id: "u1", isGM: false }, combat: null, actors: [] };
  try {
    const multiMsg = makeMessage({
      rollId: "r2",
      rolls: [
        { id: "r1", eligible: true, resolved: false },
        { id: "r2", eligible: true, resolved: false }
      ]
    });
    // Receipt paid surcharge on r1 only — r2 must still pay Shaken II +1!
    const agent = makeAgent({
      dice: 2,
      shakenGrade: 2,
      payments: {
        payR1: {
          id: "payR1",
          actorUuid: "Actor.agent1",
          messageUuid: "ChatMessage.m1",
          state: "spent",
          count: 2,
          details: { benefit: "checkBoost", rollId: "r1", boostCount: 1, surcharge: 1 },
          allocations: [
            { bonusPoolId: "", count: 1, scope: "boost" },
            { bonusPoolId: "", count: 1, scope: "surcharge" }
          ]
        }
      }
    });
    assert.equal(paidBoostSurcharge(agent, multiMsg, { rollId: "r1" }), 1);
    assert.equal(paidBoostSurcharge(agent, multiMsg, { rollId: "r2" }), 0);
    assert.equal(boostPaymentQuote(agent, multiMsg, { count: 1, rollId: "r2" }).cost, 2);
    assert.equal(rollBindingOf(multiMsg, multiMsg.flags.spycraft2).rollId, "r2");

    // Pre-charge revalidation passes when eligible, owned, and affordable
    assert.equal(validateRollBoostEligibility(agent, multiMsg, { rollId: "r2", expectedCost: 2 }).ok, true);

    // Fails if remaining dice drop before click
    agent.system.actionDice.value = 1;
    assert.equal(validateRollBoostEligibility(agent, multiMsg, { rollId: "r2", expectedCost: 2 }).ok, false);

    // Fails if bound roll becomes ineligible
    agent.system.actionDice.value = 3;
    multiMsg.flags.spycraft2.rolls[1].eligible = false;
    assert.equal(validateRollBoostEligibility(agent, multiMsg, { rollId: "r2", expectedCost: 2 }).ok, false);

    // Fails if ownership is lost
    multiMsg.flags.spycraft2.rolls[1].eligible = true;
    agent.isOwner = false;
    assert.equal(validateRollBoostEligibility(agent, multiMsg, { rollId: "r2", expectedCost: 2 }).ok, false);

    // Explicit missing rollId never silently falls back to another eligible roll
    agent.isOwner = true;
    const missingSelMsg = makeMessage({
      rollId: "r-removed",
      rolls: [{ id: "r1", eligible: true, resolved: false }]
    });
    assert.equal(rollBindingOf(missingSelMsg, missingSelMsg.flags.spycraft2).eligible, false);
    const missingQuick = quickBoost(agent, missingSelMsg.flags.spycraft2, missingSelMsg);
    assert.equal(missingQuick.affordable, false);
    assert.equal(missingQuick.blocked, true);

    // An explicitly empty roll list (`rolls: []`) is ineligible and never falls back to single-roll eligibility
    const emptyRollsMsg = makeMessage({ rollId: "r1", rolls: [] });
    assert.equal(rollBindingOf(emptyRollsMsg, emptyRollsMsg.flags.spycraft2).eligible, false);
    assert.equal(validateRollBoostEligibility(agent, emptyRollsMsg, { rollId: "r1", expectedCost: 1 }).ok, false);

    // Selection change between render (r1, surcharge already paid -> cost 1) and click (card now selects r2, cost 2):
    // validateRollBoostEligibility prices r1 explicitly (not r2) and validates against r1's real quote.
    const driftMsg = makeMessage({
      rollId: "r2",
      rolls: [
        { id: "r1", eligible: true, resolved: false },
        { id: "r2", eligible: true, resolved: false }
      ]
    });
    agent.system.actionDice.value = 1;
    assert.equal(validateRollBoostEligibility(agent, driftMsg, { rollId: "r1", expectedCost: 1 }).ok, true);
    assert.equal(validateRollBoostEligibility(agent, driftMsg, { rollId: "r2", expectedCost: 2 }).ok, false);

    // Multi-roll card without top-level rollId passes selected rollId ("r1") and askOptions:true to the split dialog,
    // including when ordinary dice are 0 and an eligible bonus pool funds the boost.
    const calls = [];
    const bonusAgent = {
      ...makeAgent({
        dice: 0,
        bonusActionDice: {
          grant1: {
            id: "grant1",
            source: "masterPlan",
            label: "Master Plan",
            unrestricted: true,
            baseDie: 4,
            baseCount: 2,
            die: 4,
            granted: 2,
            remaining: 2,
            scene: "sc1",
            session: "s1",
            mission: "initial",
            at: 0,
            needsReview: false
          }
        }
      }),
      boostCheck: (...args) => calls.push(args)
    };
    const noTopIdMsg = makeMessage({
      rolls: [
        { id: "r1", eligible: true, resolved: false },
        { id: "r2", eligible: true, resolved: false }
      ]
    });
    const splitControls = rollPipeline.chatControls({
      message: noTopIdMsg,
      check: noTopIdMsg.flags.spycraft2,
      actor: bonusAgent,
      user: globalThis.game.user,
      checkKind: "skill"
    });
    const splitBtn = splitControls.find(c => c.id === "boostControl");
    assert.ok(splitBtn, "bonus-pool split dialog must remain available when ordinary dice are 0");
    splitBtn.run();
    assert.deepEqual(calls[0][1], { rollId: "r1", askOptions: true, requireAffordable: true });
  } finally {
    globalThis.game = prevGame;
  }
});

test("W3.2(a): Shaken surcharge applies identically to threat/error/critical-injury activations", () => {
  const prevGame = globalThis.game;
  const gc = { id: "gc", isGM: true };
  globalThis.game = { user: gc, combat: null, actors: [], messages: [] };
  try {
    const attackThreat = makeMessage({ checkKind: "attack", threatConfirmed: true });
    const s2 = makeAgent({ dice: 3, shakenGrade: 2 });
    const controls = rollPipeline.chatControls({
      message: attackThreat,
      check: attackThreat.flags.spycraft2,
      actor: s2,
      user: gc,
      checkKind: "attack"
    });
    const crit = controls.find(c => c.id === "criticalControl");
    assert.match(crit.label, /Shaken II \+1/);
    assert.equal(crit.disabled, undefined);

    // Shaken IV bars critical activation
    const s4 = makeAgent({ dice: 5, shakenGrade: 4 });
    const critBarred = rollPipeline
      .chatControls({
        message: attackThreat,
        check: attackThreat.flags.spycraft2,
        actor: s4,
        user: gc,
        checkKind: "attack"
      })
      .find(c => c.id === "criticalControl");
    assert.match(critBarred.disabled, /Shaken IV/);

    // Critical injury (base 2 dice) under Shaken II costs 3 (2 base + 1 surcharge) via actionDieBenefitQuote
    const injuryQuote = actionDieBenefitQuote(s2, {
      baseCost: 2,
      benefit: "criticalSuccess",
      purpose: "Critical injury"
    });
    assert.equal(injuryQuote.cost, 3);
    assert.equal(injuryQuote.surcharge, 1);

    // Discounted laser critical hit under Shaken II with 1 die (hit.wounds base 1 - 1 laser + 1 Shaken II = 1) stays enabled
    const laserThreat = makeMessage({
      checkKind: "attack",
      threatConfirmed: true,
      attackContext: { laser: true, damageType: "laser" }
    });
    const s2OneDie = makeAgent({ dice: 1, shakenGrade: 2 });
    const laserCrit = rollPipeline
      .chatControls({
        message: laserThreat,
        check: laserThreat.flags.spycraft2,
        actor: s2OneDie,
        user: gc,
        checkKind: "attack"
      })
      .find(c => c.id === "criticalControl");
    assert.equal(laserCrit.disabled, undefined, "laser critical hit discounted to 0+1 must stay enabled with 1 die");

    // boostControl when quickBoost() returns null (errorDecisionPending for GM) still enforces Shaken IV / 0-dice
    const errMsg = makeMessage({ checkKind: "skill", naturalDie: 1, error: 1 });
    const s4Boost = rollPipeline
      .chatControls({ message: errMsg, check: errMsg.flags.spycraft2, actor: s4, user: gc, checkKind: "skill" })
      .find(c => c.id === "boostControl");
    assert.match(s4Boost?.disabled ?? "", /Shaken IV/);
    const zeroAgent = makeAgent({ dice: 0 });
    const zeroBoost = rollPipeline
      .chatControls({ message: errMsg, check: errMsg.flags.spycraft2, actor: zeroAgent, user: gc, checkKind: "skill" })
      .find(c => c.id === "boostControl");
    assert.match(zeroBoost?.disabled ?? "", /No action dice left/);
  } finally {
    globalThis.game = prevGame;
  }
});

test("W3.2(b): three distinct closing verbs and discoverable Undo after Finish", () => {
  const prevGame = globalThis.game;
  const prevFromUuid = globalThis.fromUuidSync;
  const agent = makeAgent({ dice: 2 });
  const player = { id: "u1", isGM: false };
  const gc = { id: "gc", isGM: true };
  globalThis.fromUuidSync = () => agent;
  try {
    const narratedSkill = makeMessage({ checkKind: "skill" });
    const unNarratedTake10 = makeMessage({ checkKind: "skill", checkMethod: "take10", actionDiceAllowed: false });

    // 1. Player mark-happy: "I'm done"
    globalThis.game = { user: player, combat: null, actors: [], messages: [] };
    const playerFinish = rollPipeline
      .chatControls({ message: narratedSkill, check: narratedSkill.flags.spycraft2, actor: agent, user: player })
      .find(c => c.id === "finishControl");
    assert.equal(playerFinish.label, "I'm done");

    // 2. Un-narrated card: "Finish"
    const take10Finish = rollPipeline
      .chatControls({ message: unNarratedTake10, check: unNarratedTake10.flags.spycraft2, actor: agent, user: player })
      .find(c => c.id === "finishControl");
    assert.equal(take10Finish.label, "Finish");

    // 3. GC narrate & close: "Narrate and finish" (becomes primary when player marked happy)
    globalThis.game = { user: gc, combat: null, actors: [], messages: [] };
    const happyMsg = makeMessage({ checkKind: "skill", happy: happyMark(narratedSkill.flags.spycraft2) });
    const gcStep = nextCardStep(happyMsg, { user: gc });
    assert.equal(gcStep.label, "Narrate and finish");
    assert.equal(gcStep.stage, "finish");

    // 4. Undo stays discoverable on the card after Finish using real production note shapes (damageCard.messageId,
    // cardBoost.messageId, cardMarks) and skips notes already marked `done: true` so older active notes stay reachable.
    const finishedMsg = makeMessage({ checkKind: "damage", resolved: true });
    const activeDamageUndo = {
      id: "u-active",
      isAuthor: true,
      flags: { spycraft2: { undo: { damageCard: { messageId: "m1", targetUuid: "Actor.t" }, done: false } } }
    };
    const completedUndo = {
      id: "u-done",
      isAuthor: true,
      flags: { spycraft2: { undo: { cardMarks: [{ messageId: "m1", key: "resolved" }], done: true } } }
    };
    globalThis.game = { user: gc, combat: null, actors: [], messages: [finishedMsg, activeDamageUndo, completedUndo] };
    assert.equal(linkedUndoNote(finishedMsg, gc), activeDamageUndo);
    const boostUndo = {
      id: "u-boost",
      isAuthor: true,
      flags: { spycraft2: { undo: { cardBoost: { messageId: "m1" }, done: false } } }
    };
    globalThis.game = { user: gc, combat: null, actors: [], messages: [finishedMsg, activeDamageUndo, boostUndo] };
    assert.equal(linkedUndoNote(finishedMsg, gc), boostUndo);
    const undoCtrl = rollPipeline
      .chatControls({ message: finishedMsg, check: finishedMsg.flags.spycraft2, actor: agent, user: gc })
      .find(c => c.id === "finishedUndoControl");
    assert.equal(undoCtrl?.label, "Undo");
  } finally {
    globalThis.game = prevGame;
    globalThis.fromUuidSync = prevFromUuid;
  }
});

test("W3.2(c): visibleModifierPills is strictly mayExplain()-gated and strips private modifiers for players", () => {
  const prevFromUuid = globalThis.fromUuidSync;
  const npc = { type: "npc", uuid: "Actor.npc1", isOwner: false };
  const agent = { type: "agent", uuid: "Actor.agent1", isOwner: false };
  globalThis.fromUuidSync = uuid => (uuid === "Actor.npc1" ? npc : uuid === "Actor.agent1" ? agent : null);
  try {
    const player = { id: "p1", isGM: false };
    const gc = { id: "gc", isGM: true };

    // Open NPC roll viewed by non-GM non-owner player: ZERO pills leaked
    const npcMsg = {
      isAuthor: false,
      blind: false,
      isContentVisible: true,
      flags: {
        spycraft2: {
          actorUuid: "Actor.npc1",
          checkKind: "attack",
          modifiers: [
            { id: "flank", label: "Flanking", value: 2, source: "map" },
            { id: "secret", label: "Hidden Ambush", value: 4, hidden: true }
          ]
        }
      }
    };
    assert.equal(mayExplain(npcMsg, npcMsg.flags.spycraft2, player), false);
    assert.deepEqual(visibleModifierPills(npcMsg, npcMsg.flags.spycraft2, player), []);
    // GC sees all NPC modifiers
    assert.equal(visibleModifierPills(npcMsg, npcMsg.flags.spycraft2, gc).length, 2);

    // Agent roll viewed by teammate: public pills visible, gcOnly/private/droppedDuplicate stripped
    const agentMsg = {
      isAuthor: false,
      blind: false,
      isContentVisible: true,
      flags: {
        spycraft2: {
          actorUuid: "Actor.agent1",
          checkKind: "attack",
          modifiers: [
            { id: "pb", label: "Point blank", value: 1, source: "map" },
            { id: "rng", label: "Range", value: -2, source: "map" },
            { id: "dup", label: "Prone", value: -2, droppedDuplicate: true },
            { id: "priv", label: "NPC immunity", value: 0, recipient: "gc" }
          ]
        }
      }
    };
    const teammatePills = visibleModifierPills(agentMsg, agentMsg.flags.spycraft2, player);
    assert.deepEqual(
      teammatePills.map(p => p.text),
      ["Point blank +1", "Range −2"]
    );
  } finally {
    globalThis.fromUuidSync = prevFromUuid;
  }
});

test("W3.2(a): post-evaluate affordability recheck blocks payment if dice deplete during async roll evaluation", async () => {
  const prevGame = globalThis.game,
    prevRoll = globalThis.Roll,
    prevUi = globalThis.ui,
    prevFromUuid = globalThis.fromUuidSync;
  const Base = ActorOutcomes(class {});
  const actor = new Base();
  Object.assign(actor, makeAgent({ dice: 1, die: 4 }));
  actor.update = async () => {
    throw new Error("must not write actor update when dice depleted during evaluation");
  };
  const msg = makeMessage({ checkKind: "skill", rawTotal: 14 });
  globalThis.game = { user: { id: "u1", isGM: false }, combat: null, actors: [], messages: [] };
  globalThis.fromUuidSync = uuid => (uuid === actor.uuid ? actor : null);
  globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
  globalThis.Roll = class {
    constructor(formula) {
      this.formula = formula;
    }
    async evaluate() {
      // Simulate concurrent spend depleting ordinary action dice while the roll evaluates.
      actor.system.actionDice.value = 0;
      this.dice = [{ total: 3 }];
      return this;
    }
  };
  try {
    await assert.rejects(
      async () => {
        await actor.boostCheck(msg, { count: 1, bonusPoolId: "", rollId: "roll-0", requireAffordable: true });
      },
      err => err instanceof Refusal && /Not enough action dice remain/.test(err.message)
    );
  } finally {
    globalThis.game = prevGame;
    globalThis.Roll = prevRoll;
    globalThis.ui = prevUi;
    globalThis.fromUuidSync = prevFromUuid;
  }
});

test("W3.2(a): bonus-only boost with requireAffordable succeeds even when ordinary action dice are negative", async () => {
  const prevGame = globalThis.game,
    prevRoll = globalThis.Roll,
    prevUi = globalThis.ui,
    prevFromUuid = globalThis.fromUuidSync,
    prevChatMessage = globalThis.ChatMessage;
  const Base = ActorOutcomes(class {});
  const actor = new Base();
  Object.assign(
    actor,
    makeAgent({
      dice: -1,
      die: 4,
      bonusActionDice: {
        grant1: {
          id: "grant1",
          source: "masterPlan",
          label: "Master Plan",
          unrestricted: true,
          baseDie: 4,
          baseCount: 2,
          die: 4,
          granted: 2,
          remaining: 2,
          scene: "sc1",
          session: "s1",
          mission: "initial",
          at: 0,
          needsReview: false
        }
      }
    })
  );
  let actorUpdated = false;
  actor.update = async patch => {
    actorUpdated = true;
    if (patch["system.bonusActionDice.grant1.remaining"] !== undefined) {
      actor.system.bonusActionDice.grant1.remaining = patch["system.bonusActionDice.grant1.remaining"];
    }
    return actor;
  };
  actor.syncRollErrorEffect = async () => null;
  const msg = makeMessage({ checkKind: "skill", rawTotal: 14, naturalDie: 10 });
  msg.update = async patch => {
    if (patch["flags.spycraft2"]) msg.flags.spycraft2 = patch["flags.spycraft2"];
    return msg;
  };
  globalThis.game = { user: { id: "u1", isGM: false }, combat: null, actors: [], messages: [] };
  globalThis.fromUuidSync = uuid => (uuid === actor.uuid ? actor : null);
  globalThis.ui = { notifications: { warn() {}, error() {}, info() {} } };
  globalThis.ChatMessage = { getSpeaker: () => ({ alias: "Rook" }) };
  globalThis.Roll = class {
    constructor(formula) {
      this.formula = formula;
    }
    async evaluate() {
      this.dice = [{ total: 3 }];
      return this;
    }
    async toMessage() {
      return null;
    }
  };
  try {
    const result = await actor.boostCheck(msg, {
      count: 1,
      bonusPoolId: "grant1",
      rollId: "roll-0",
      requireAffordable: true
    });
    assert.equal(actorUpdated, true);
    assert.equal(actor.system.bonusActionDice.grant1.remaining, 1);
    assert.equal(result.added, 3);
  } finally {
    globalThis.game = prevGame;
    globalThis.Roll = prevRoll;
    globalThis.ui = prevUi;
    globalThis.fromUuidSync = prevFromUuid;
    globalThis.ChatMessage = prevChatMessage;
  }
});

test("#849: compact spend labels translate independently of the full label", t => {
  const previous = globalThis.game;
  t.after(() => {
    globalThis.game = previous;
  });
  const user = { id: "u1", isGM: false };
  const Text = {
    [keyOf("Spend 1 action die (+{0}d{1})")]: "Roll {0}d{1}",
    [keyOf("1 die (+{0}d{1})")]: "d{1} × {0}",
    [keyOf("{0} dice, {1}")]: "{1} ({0})"
  };
  globalThis.game = { user, combat: null, actors: [], i18n: { translations: { SPYCRAFT: { Text } } } };
  const message = makeMessage();
  const quick = shakenGrade =>
    rollPipeline
      .chatControls({
        message,
        check: message.flags.spycraft2,
        actor: makeAgent({ dice: 2, shakenGrade }),
        user,
        checkKind: "skill"
      })
      .find(c => c.id === "quickBoostControl");
  assert.equal(quick(1).label, "Roll 1d4");
  assert.equal(quick(1).compactLabel, "d4 × 1");
  assert.equal(quick(2).compactLabel, "Shaken II (2)");
  assert.equal(quick(4).compactLabel, "Shaken IV (+1d4)");
});
