import test from "node:test";
import assert from "node:assert/strict";
import {
  beginNpcHitDefense,
  npcHitDefenseOutcome,
  addNpcHitDefenseDie,
  npcDefenseRerollProof,
  npcDefenseRerollOutcome,
  correctNpcHitDefense,
  npcDefenseFinalizedSnapshot,
  reopenNpcHitDefense
} from "../module/rules/gc/post-hit-defense.mjs";
import { attackOutcome } from "../module/rules/damage-application.mjs";
import {
  beginNpcDefenseReview,
  boostNpcHitDefense,
  reviewNpcHitDefense,
  recoverNpcHitDefense,
  validateNpcDefenseReroll,
  fixNpcHitDefense,
  reopenNpcHitDefenseDecision,
  cancelNpcHitDefenseReopening
} from "../module/apps/gc/post-hit-defense.mjs";
import { applyUndo } from "../module/apps/undo.mjs";
import { combatTurnMark, turnStartedSince } from "../module/apps/flat-footed-delivery.mjs";
import { actionDieBoostPlan } from "../module/rules/action-dice.mjs";
import { rollPipeline } from "../module/rules/roll-pipeline.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const check = (total = 18) => ({
  actorUuid: "Actor.attacker",
  checkKind: "attack",
  rawTotal: total,
  effectiveTotal: total,
  naturalDie: 12,
  threat: 20,
  error: 1,
  attackContext: {}
});

test("quick attacks wait for the owning player's Defense and then reuse its checked figure", async () => {
  const ctx = appContext(),
    { resolveQuickAttack } = await import("../module/apps/damage-application.mjs");
  ctx.attacker.type = "npc";
  ctx.npc.type = "agent";
  ctx.npc.statuses.clear();
  ctx.npc.testUserPermission = () => true;
  game.users = [{ id: "player", active: true, isGM: false }];
  ctx.attack.flags.spycraft2.attackContext.targetActorUuid = ctx.npc.uuid;
  await resolveQuickAttack(ctx.attack);
  assert.equal(ctx.attack.flags.spycraft2.attackResolution, undefined);
  assert.equal(ctx.attack.flags.spycraft2.defenseResponsePending.state, "waiting");
  ctx.attack.flags.spycraft2.incomingDefense = { targetUuid: ctx.npc.uuid, total: 20, cover: 0 };
  await resolveQuickAttack(ctx.attack);
  assert.equal(ctx.attack.flags.spycraft2.attackResolution.defense, 20);
  assert.equal(ctx.attack.flags.spycraft2.attackResolution.hit, false);
});

test("default Resolve uses a hidden opponent's checked Defense rather than its sheet value", async () => {
  const ctx = appContext(),
    { resolveAttack } = await import("../module/apps/damage-application.mjs");
  ctx.npc.type = "agent";
  ctx.npc.isOwner = false;
  game.user = { id: "attacker-player", isGM: false };
  ctx.npc.statuses.clear();
  ctx.attack.flags.spycraft2.attackContext.targetActorUuid = ctx.npc.uuid;
  ctx.attack.flags.spycraft2.incomingDefense = { targetUuid: ctx.npc.uuid, total: 20, cover: 0 };
  const result = await resolveAttack(ctx.attack);
  assert.equal(result.defense, 20);
  assert.equal(result.hit, false);
  assert.equal(result.defenseHidden, true);
});

test("GC hand-set notes retain the map value shown at opening and ignore unedited cover after movement", async () => {
  const { resolveAttack } = await import("../module/apps/damage-application.mjs"),
    { systemDialog } = await import("../module/apps/dialog-theme.mjs");
  const input = systemDialog.input;
  try {
    for (const edited of ["", "1"]) {
      const ctx = appContext();
      ctx.npc.type = "agent";
      ctx.npc.statuses.clear();
      systemDialog.input = async () => ({
        targetUuid: ctx.npc.uuid,
        defense: "",
        cover: "0",
        coverLive: "1",
        coverEdited: edited,
        coverMap: "3"
      });
      const result = await resolveAttack(ctx.attack, { ask: true });
      if (!edited) assert.equal(result.byHand, null);
      else {
        assert.equal(result.byHand.cover, true);
        assert.equal(result.byHand.mapCoverLabel, "Three-quarters (3/4)");
        assert.equal(result.byHand.coverLabel, "None");
      }
    }
  } finally {
    systemDialog.input = input;
  }
});

test("repeated Resolve shares one cover question and cancellation permits a later attempt", async () => {
  const ctx = appContext(),
    { resolveAttack } = await import("../module/apps/damage-application.mjs"),
    { systemDialog } = await import("../module/apps/dialog-theme.mjs"),
    old = systemDialog.input;
  ctx.npc.type = "agent";
  ctx.attack.flags.spycraft2.weaponUuid = "Actor.attacker.Item.weapon";
  let opened = 0,
    release,
    shown;
  const ready = new Promise(resolve => (shown = resolve));
  systemDialog.input = async () => {
    opened++;
    shown();
    return new Promise(resolve => (release = resolve));
  };
  try {
    const first = resolveAttack(ctx.attack, { targetUuid: ctx.npc.uuid, defense: 10, cover: 2 });
    const repeated = resolveAttack(ctx.attack, { targetUuid: ctx.npc.uuid, defense: 10, cover: 2 });
    assert.equal(first, repeated);
    await ready;
    assert.equal(opened, 1);
    release(null);
    assert.equal(await first, null);
    systemDialog.input = async () => {
      opened++;
      return null;
    };
    assert.equal(await resolveAttack(ctx.attack, { targetUuid: ctx.npc.uuid, defense: 10, cover: 2 }), null);
    assert.equal(opened, 2);
  } finally {
    systemDialog.input = old;
  }
});

test("a reloaded player's pending cover request refuses a second dispatch and keeps waiting guidance", async () => {
  const ctx = appContext(),
    { resolveAttack } = await import("../module/apps/damage-application.mjs"),
    { checkGuidance } = await import("../module/rolls/chat-guidance.mjs");
  game.user.isGM = false;
  // A request's time is on the server's clock (#659).
  game.time = { serverTime: 5000 };
  const restored = JSON.parse(
    JSON.stringify({
      ...ctx.attack.flags.spycraft2,
      coverRequest: { id: "pending-cover", state: "waiting", expiresAt: 5000 + 60000 }
    })
  );
  ctx.attack.flags.spycraft2 = restored;
  assert.equal(await resolveAttack(ctx.attack), false);
  assert.equal(checkGuidance(restored).title, "Waiting for the GC");
  assert.match(checkGuidance(restored).note, /survives a reload/);
});
function start(c = check(), extra = {}) {
  const defense = 15,
    original = {
      targetUuid: "Actor.npc",
      targetName: "NPC",
      total: c.effectiveTotal,
      defense,
      cover: null,
      specialistDodge: 0,
      ...attackOutcome({ total: c.effectiveTotal, defense, fireAction: c.attackContext?.fireAction }),
      ...extra
    };
  return beginNpcHitDefense(c, original, {
    id: "review",
    attackerUuid: c.actorUuid,
    targetUuid: original.targetUuid,
    session: "s1",
    scene: "scene1"
  });
}
const boost = (id, rolls, die = 4) => ({
  id,
  sourceUuid: `ChatMessage.${id}`,
  die,
  rolls,
  total: rolls.reduce((sum, n) => sum + n, 0)
});

test("dramatic post-hit dice can turn a hit into a miss, apply only to this attack and preserve the original Defense", () => {
  const c = check(),
    review = start(c),
    first = addNpcHitDefenseDie(review, c, boost("a", [2]));
  assert.equal(npcHitDefenseOutcome(first, c).hit, true);
  const next = addNpcHitDefenseDie(first, c, boost("b", [2])),
    result = npcHitDefenseOutcome(next, c);
  assert.equal(result.defense, 19);
  assert.equal(result.hit, false);
  assert.equal(result.hits, 0);
  assert.equal(result.gcDefenseBoost.total, 4);
  assert.equal(review.original.defense, 15);
  assert.equal(review.boosts.length, 0);
  assert.deepEqual(addNpcHitDefenseDie(next, c, boost("b", [2])), next);
  assert.throws(() => addNpcHitDefenseDie(next, c, boost("c", [2])), /still hits/);
});

test("exploding dice are validated and a saved receipt cannot contribute twice", () => {
  const c = check(30),
    review = start(c),
    b = boost("a", [1, 4, 2]),
    next = addNpcHitDefenseDie(review, c, b);
  assert.equal(npcHitDefenseOutcome(next, c).gcDefenseBoost.total, 7);
  assert.deepEqual(addNpcHitDefenseDie(next, c, b), next);
  for (const invalid of [boost("b", [4]), boost("b", [2, 3]), boost("b", [0]), { ...b, total: 99 }, { ...b, die: 3 }])
    assert.throws(() => addNpcHitDefenseDie(review, c, invalid));
  assert.throws(() => addNpcHitDefenseDie(next, c, { ...b, rolls: [3], total: 3 }), /conflicts/);
});

test("failed attack rerolls retain paid Defense, including cumulative dice across further misses", () => {
  const c = check(18),
    r = npcHitDefenseOutcome(addNpcHitDefenseDie(start(c), c, boost("first", [4], 6)), c),
    source = { ...c, attackResolution: r, gcPostHitDefense: r.gcDefenseBoost, successConfirmed: false },
    proof = npcDefenseRerollProof(source, "ChatMessage.original");
  assert.equal(proof.resolution.defense, 19);
  assert.equal(proof.boost.total, 4);
  assert.equal(npcDefenseRerollOutcome(proof, check(20)).hit, true);
  const failed = {
      ...check(18),
      npcDefenseReroll: proof,
      successConfirmed: false,
      attackResolution: npcDefenseRerollOutcome(proof, check(18))
    },
    again = npcDefenseRerollProof(failed, "ChatMessage.reroll");
  assert.equal(again.boost.total, 4, "the earlier die is retained once");
  const nextCheck = { ...check(20), npcDefenseReroll: again },
    nextReview = beginNpcHitDefense(nextCheck, npcDefenseRerollOutcome(again, nextCheck), {
      id: "next",
      attackerUuid: c.actorUuid,
      targetUuid: "Actor.npc",
      session: "s1",
      scene: "scene1"
    }),
    nextResult = npcHitDefenseOutcome(addNpcHitDefenseDie(nextReview, nextCheck, boost("second", [2])), nextCheck),
    third = npcDefenseRerollProof(
      {
        ...nextCheck,
        attackResolution: nextResult,
        gcPostHitDefense: nextResult.gcDefenseBoost,
        successConfirmed: false
      },
      "ChatMessage.second"
    );
  assert.equal(third.resolution.defense, 21);
  assert.equal(third.boost.total, 6);
  assert.equal(third.boost.sources.length, 2);
  assert.throws(() => npcDefenseRerollProof({ ...source, successConfirmed: true }, "ChatMessage.source"));
  assert.throws(
    () =>
      npcDefenseRerollProof(
        { ...source, gcPostHitDefense: { ...r.gcDefenseBoost, feats: undefined } },
        "ChatMessage.legacy"
      ),
    /snapshot needs GC review/
  );
  assert.throws(() => npcDefenseRerollOutcome({ ...proof, targetUuid: "Actor.other" }, c));
});

test("increased Defense recalculates burst hits and whether cover alone caused the miss", () => {
  const c = check(20);
  c.attackContext.fireAction = { action: "twoShotBurst" };
  const review = start(c, { cover: { grade: 1, bonus: 2 } }),
    next = addNpcHitDefenseDie(review, c, boost("a", [4, 2]));
  const r = npcHitDefenseOutcome(next, c);
  assert.equal(r.defense, 21);
  assert.equal(r.hit, false);
  assert.equal(r.hitsCover, true);
  const low = check(18),
    noCoverHit = addNpcHitDefenseDie(start(low, { cover: { grade: 1, bonus: 2 } }), low, boost("a", [4, 2]));
  assert.equal(npcHitDefenseOutcome(noCoverHit, low).hitsCover, false);
});

test("a changed attack, completed result, superseded card or malformed decision stops the pending workflow", () => {
  const c = check(),
    review = start(c);
  for (const mutate of [
    r => r.effectiveTotal++,
    r => (r.actorUuid = "Actor.other"),
    r => (r.resolved = true),
    r => (r.superseded = true),
    r => (r.criticalSuccess = true)
  ]) {
    const changed = structuredClone(c);
    mutate(changed);
    assert.throws(() => npcHitDefenseOutcome(review, changed), /attack changed/);
  }
  for (const mutate of [
    r => (r.version = 9),
    r => (r.original.targetUuid = "Actor.other"),
    r => (r.original.defense = -1),
    r => (r.session = ""),
    r => (r.boosts = {})
  ]) {
    const broken = structuredClone(review);
    mutate(broken);
    assert.throws(() => npcHitDefenseOutcome(broken, c), /Review/);
  }
  assert.throws(() => start({ ...c, resolved: true }), /unresolved hit/);
});

let appSettings, appValues, appRng, appSerial, failReviewWrite, failFinalCleanup;
function patchDoc(doc, change) {
  for (const [path, value] of Object.entries(change)) {
    const keys = path.split(".");
    let at = doc;
    for (const key of keys.slice(0, -1)) at = at[key] ??= {};
    if (keys.at(-1).startsWith("-=")) delete at[keys.at(-1).slice(2)];
    else at[keys.at(-1).replace(/^==/, "")] = structuredClone(value);
  }
}
function appContext() {
  appSettings = {
    usagePeriods: { scene: "scene1", session: "s1" },
    sceneState: { scene: "scene1", dramatic: true },
    gcActionDice: { session: "s1", value: 10 }
  };
  appValues = [3];
  appRng = 0;
  appSerial = 0;
  failReviewWrite = false;
  failFinalCleanup = false;
  const confirmed = [],
    attacker = {
      uuid: "Actor.attacker",
      name: "Attacker",
      isOwner: true,
      type: "agent",
      system: { activeFeatNames: [], classLevels: {} },
      async confirmCheckOutcome(message, opts) {
        confirmed.push(opts.succeeded);
        await message.update({ "flags.spycraft2.successConfirmed": opts.succeeded });
      }
    },
    npc = {
      uuid: "Actor.npc",
      name: "NPC",
      type: "npc",
      isOwner: true,
      statuses: new Set(["flat-footed"]),
      system: { npcType: "standard", npcProfile: { enabled: false }, defense: { total: 10 } }
    },
    attack = {
      id: "attack",
      uuid: "ChatMessage.attack",
      isAuthor: true,
      isOwner: true,
      flags: { spycraft2: { ...check(12), formula: "1d20", rollData: {} } },
      async update(change) {
        if (failFinalCleanup && Object.hasOwn(change, "flags.spycraft2.-=npcDefensePending"))
          throw Error("Final cleanup write failed");
        if (failReviewWrite && change["flags.spycraft2.npcDefensePending"]?.boosts?.length)
          throw Error("Pending decision write failed");
        patchDoc(this, change);
      }
    },
    messages = [attack];
  messages.get = id => messages.find(m => m.id === id);
  globalThis.game = {
    ready: false,
    user: { id: "gc", isGM: true },
    actors: [attacker, npc],
    messages,
    combats: [],
    settings: { get: (_s, key) => appSettings[key], set: async (_s, key, v) => (appSettings[key] = structuredClone(v)) }
  };
  globalThis.fromUuid = async uuid => [attacker, npc, ...messages].find(d => d.uuid === uuid);
  globalThis.fromUuidSync = uuid => [attacker, npc, ...messages].find(d => d.uuid === uuid);
  globalThis.foundry = {
    utils: { escapeHTML, randomID: () => `id${++appSerial}` },
    applications: { api: { DialogV2: { input: async () => null, confirm: async () => true } } }
  };
  globalThis.ui = { notifications: { warn: () => null, error: () => null } };
  globalThis.ChatMessage = {
    getSpeaker: () => ({}),
    getWhisperRecipients: () => [{ id: "gc" }],
    create: async data => {
      const m = {
        author: game.user,
        ...structuredClone(data),
        id: `m${++appSerial}`,
        uuid: `ChatMessage.m${appSerial}`,
        isOwner: true,
        async update(change) {
          patchDoc(this, change);
        }
      };
      messages.push(m);
      return m;
    }
  };
  globalThis.Roll = class {
    async evaluate() {
      appRng++;
      this.total = appValues.shift();
      return this;
    }
  };
  const original = {
    targetUuid: npc.uuid,
    targetName: npc.name,
    defense: 10,
    total: 12,
    cover: null,
    specialistDodge: 0,
    hit: true,
    hits: 1,
    margin: 2
  };
  return {
    attacker,
    npc,
    attack,
    original,
    confirmed,
    source: () => [...messages].reverse().find(m => m.flags.spycraft2.gcDefenseDelivery),
    undo: () => [...messages].reverse().find(m => m.flags.spycraft2.undo)
  };
}
async function finish(ctx) {
  const { settleAttackResolution } = await import("../module/apps/damage-application.mjs");
  return reviewNpcHitDefense(ctx.attack, {
    action: "finalize",
    finalize: (r, target, id) => settleAttackResolution(ctx.attack, ctx.attacker, target, r, { npcDefenseReviewId: id })
  });
}

test("an initial hit waits without settling effects, and the GC may finalize it without spending dice", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  assert.equal(ctx.attack.flags.spycraft2.attackResolution, undefined);
  assert.equal(ctx.attack.flags.spycraft2.resolved, undefined);
  assert.equal(ctx.confirmed.length, 0);
  const result = await finish(ctx);
  assert.equal(result.hit, true);
  assert.deepEqual(ctx.confirmed, [true]);
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending, undefined);
  assert.equal(ctx.attack.flags.spycraft2.gcPostHitDefense.total, 0);
  assert.notEqual(ctx.attack.flags.spycraft2.resolved, true);
  assert.equal(appSettings.gcActionDice.value, 10);
  assert.equal(appRng, 0);
  const controls = rollPipeline.chatControls({
    message: ctx.attack,
    actor: ctx.attacker,
    check: ctx.attack.flags.spycraft2,
    user: game.user,
    checkKind: "attack"
  });
  assert.equal(
    controls.some(control => control.label?.includes("Resolve")),
    false
  );
  assert.equal(actionDieBoostPlan({}, ctx.attack.flags.spycraft2).blocked, true);
});

test("a single-hit Triumph cannot spend a new NPC Defense die and still finalizes above its attack total", async () => {
  const ctx = appContext();
  Object.assign(ctx.attack.flags.spycraft2, { rawTotal: 80, effectiveTotal: 80 });
  Object.assign(ctx.original, { defense: 100, total: 80, margin: -20 });
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  const count = game.messages.length;
  await assert.rejects(() => boostNpcHitDefense(ctx.attack), /cannot reduce/);
  assert.equal(appRng, 0);
  assert.equal(appSettings.gcActionDice.value, 10);
  assert.equal(game.messages.length, count);
  const result = await finish(ctx);
  assert.equal(result.hit, true);
  assert.equal(result.hits, 1);
  assert.equal(result.defense, 100);
  assert.deepEqual(ctx.confirmed, [true]);
});

test("a failed final cleanup resumes the confirmed outcome without confirming or paying twice", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  failFinalCleanup = true;
  await assert.rejects(finish(ctx), /Final cleanup write failed/);
  assert.deepEqual(ctx.confirmed, [true]);
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending.state, "finalizing");
  failFinalCleanup = false;
  const result = await finish(ctx);
  assert.equal(result.hit, true);
  assert.deepEqual(ctx.confirmed, [true]);
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending, undefined);
  assert.equal(ctx.attack.flags.spycraft2.resolved, undefined);
  assert.equal(appSettings.gcActionDice.value, 10);
});

test("one post-hit die changes only the attack's Defense; a miss never triggers hit settlement or damage entitlement", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await boostNpcHitDefense(ctx.attack);
  assert.equal(appSettings.gcActionDice.value, 9);
  assert.equal(ctx.npc.system.defense.total, 10);
  assert.equal(ctx.confirmed.length, 0);
  assert.equal(ctx.source().flags.spycraft2.gcDefenseDelivery.state, "complete");
  assert.deepEqual(ctx.source().flags.spycraft2.gcDefenseDelivery.rolls, [3]);
  const r = await finish(ctx);
  assert.equal(r.defense, 13);
  assert.equal(r.hit, false);
  assert.deepEqual(ctx.confirmed, [false]);
  assert.equal(ctx.npc.statuses.has("flat-footed"), true);
  assert.equal(ctx.attack.flags.spycraft2.attackResolution.hits, 0);
  assert.equal(ctx.attack.flags.spycraft2.gcPostHitDefense.total, 3);
  await assert.rejects(applyUndo(ctx.undo()), /still-pending attack/);
  assert.equal(appSettings.gcActionDice.value, 9);
});

test("pending Defense dice can be undone before settlement and their completed source cannot replay", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await boostNpcHitDefense(ctx.attack);
  await applyUndo(ctx.undo());
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending.boosts.length, 0);
  assert.equal(appSettings.gcActionDice.value, 10);
  await recoverNpcHitDefense(ctx.npc, ctx.source(), {
    confirmed: true,
    results: "3",
    note: "Completed source checked"
  });
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending.boosts.length, 0);
  assert.equal(appRng, 1);
  assert.equal(appSettings.gcActionDice.value, 10);
});

test("a failed post-hit effect write holds the die and payment, and recovery applies it once", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  failReviewWrite = true;
  await assert.rejects(boostNpcHitDefense(ctx.attack), /Pending decision write failed/);
  assert.equal(appSettings.gcActionDice.settlementReview.needsReview, true);
  assert.equal(appSettings.gcActionDice.value, 9);
  assert.equal(ctx.source().flags.spycraft2.gcDefenseDelivery.state, "rolled");
  await assert.rejects(finish(ctx), /Recover/);
  failReviewWrite = false;
  await recoverNpcHitDefense(ctx.npc, ctx.source(), {
    confirmed: true,
    results: "3",
    note: "Die/payment checked"
  });
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending.boosts.length, 1);
  assert.equal(appSettings.gcActionDice.settlementReview.needsReview, false);
  assert.equal(appSettings.gcActionDice.value, 9);
  assert.equal(appRng, 1);
});

test("concurrent stale decisions cannot spend twice without reviewing the first die's result", async () => {
  const ctx = appContext();
  appValues = [2, 2];
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  const results = await Promise.allSettled([boostNpcHitDefense(ctx.attack), boostNpcHitDefense(ctx.attack)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending.boosts.length, 1);
  assert.equal(appSettings.gcActionDice.value, 9);
  assert.equal(appRng, 1);
  await boostNpcHitDefense(ctx.attack);
  assert.equal(appSettings.gcActionDice.value, 8);
  assert.equal(appRng, 2);
});

test("players may request the initial decision without reading a private NPC's rules, but only the GC spends", async () => {
  const ctx = appContext(),
    system = ctx.npc.system;
  game.user.isGM = false;
  ctx.npc.isOwner = false;
  Object.defineProperty(ctx.npc, "system", {
    configurable: true,
    get: () => {
      throw Error("Private NPC read");
    }
  });
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await assert.rejects(boostNpcHitDefense(ctx.attack), /GC decides/);
  assert.equal(appSettings.gcActionDice.value, 10);
  assert.equal(appRng, 0);
  Object.defineProperty(ctx.npc, "system", { configurable: true, value: system });
});

test("replacement attacks ignore live Defense changes, keep the original payment and allow only new reaction dice", async () => {
  const ctx = appContext(),
    { resolveAttack } = await import("../module/apps/damage-application.mjs");
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await boostNpcHitDefense(ctx.attack);
  await finish(ctx);
  const proof = npcDefenseRerollProof(ctx.attack.flags.spycraft2, ctx.attack.uuid),
    options = { npcDefenseReroll: proof, rerollOf: ctx.attack.uuid };
  await validateNpcDefenseReroll({ actor: ctx.attacker, options, checkKind: "attack" });
  await assert.rejects(
    validateNpcDefenseReroll({
      actor: ctx.attacker,
      options: { ...options, npcDefenseReroll: { ...proof, resolution: { ...proof.resolution, defense: 1 } } },
      checkKind: "attack"
    }),
    /retain its original/
  );
  const makeReplacement = (id, total, p) => ({
    id,
    uuid: `ChatMessage.${id}`,
    isAuthor: true,
    isOwner: true,
    flags: { spycraft2: { ...check(total), npcDefenseReroll: p } },
    async update(change) {
      patchDoc(this, change);
    }
  });
  const first = makeReplacement("replacement", 12, proof);
  game.messages.push(first);
  ctx.npc.system.defense.total = 99;
  await resolveAttack(first);
  assert.equal(first.flags.spycraft2.attackResolution.defense, 13);
  assert.equal(first.flags.spycraft2.attackResolution.hit, false);
  assert.equal(appSettings.gcActionDice.value, 9);
  const nextProof = npcDefenseRerollProof(first.flags.spycraft2, first.uuid),
    second = makeReplacement("next", 14, nextProof);
  game.messages.push(second);
  await resolveAttack(second);
  assert.equal(second.flags.spycraft2.npcDefensePending.original.defense, 13);
  appValues = [2];
  await boostNpcHitDefense(second);
  await finish({ ...ctx, attack: second });
  assert.equal(second.flags.spycraft2.attackResolution.defense, 15);
  assert.equal(second.flags.spycraft2.attackResolution.hit, false);
  assert.equal(appSettings.gcActionDice.value, 8);
  assert.equal(appRng, 2);
  assert.equal(npcDefenseRerollProof(second.flags.spycraft2, second.uuid).boost.total, 5);
});

test("a Defense correction keeps every paid die and records the old value, the new one and why", () => {
  const c = check(),
    paid = addNpcHitDefenseDie(start(c), c, boost("a", [2])),
    fixed = correctNpcHitDefense(paid, c, { defense: 13, by: "gc", reason: " Cover misread " });
  assert.deepEqual(fixed.boosts, paid.boosts);
  assert.equal(fixed.original.defense, 15);
  assert.deepEqual(fixed.corrections, [{ from: 15, defense: 13, by: "gc", reason: "Cover misread" }]);
  const result = npcHitDefenseOutcome(fixed, c);
  assert.equal(result.defense, 15);
  assert.equal(result.hit, true);
  assert.deepEqual(result.gcDefenseBoost.corrections, fixed.corrections);
  assert.equal(correctNpcHitDefense(fixed, c, { defense: 20, by: "gc", reason: "x" }).corrections[1].from, 13);
  assert.throws(() => correctNpcHitDefense(fixed, c, { defense: 13, by: "gc", reason: "x" }), /same/);
  assert.throws(() => correctNpcHitDefense(fixed, c, { defense: 12, by: "gc", reason: " " }), /why/);
  assert.throws(() => correctNpcHitDefense(fixed, c, { defense: -1, by: "gc", reason: "x" }), /whole number/);
  assert.throws(
    () => correctNpcHitDefense({ ...fixed, state: "finalizing" }, c, { defense: 12, by: "gc", reason: "x" }),
    /Undo/
  );
  assert.throws(() => npcHitDefenseOutcome({ ...fixed, corrections: [{ defense: 3 }] }, c), /corrections/);
});

test("the GC corrects a pending NPC Defense after paying a die, and the final result keeps both", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await boostNpcHitDefense(ctx.attack);
  assert.equal(appSettings.gcActionDice.value, 9);
  await fixNpcHitDefense(ctx.attack, { defense: 8, reason: "Wrong Defense on the sheet" });
  assert.equal(appSettings.gcActionDice.value, 9);
  assert.deepEqual(ctx.attack.flags.spycraft2.npcDefensePending.boosts[0].rolls, [3]);
  const r = await finish(ctx);
  assert.equal(r.defense, 11);
  assert.equal(r.hit, true);
  assert.equal(ctx.attack.flags.spycraft2.gcPostHitDefense.total, 3);
  assert.deepEqual(
    ctx.attack.flags.spycraft2.gcPostHitDefense.corrections.map(row => [row.from, row.defense, row.by]),
    [[10, 8, "gc"]]
  );
});

test("a Defense correction made after a paid die keeps that die's Undo, and Undo keeps the correction", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await boostNpcHitDefense(ctx.attack);
  assert.equal(appSettings.gcActionDice.value, 9);
  await fixNpcHitDefense(ctx.attack, { defense: 8, reason: "Wrong Defense on the sheet" });
  await applyUndo(ctx.undo());
  const pending = ctx.attack.flags.spycraft2.npcDefensePending;
  assert.equal(pending.boosts.length, 0, "the die is taken back");
  assert.equal(appSettings.gcActionDice.value, 10, "and its payment returned");
  assert.deepEqual(
    pending.corrections.map(row => [row.from, row.defense]),
    [[10, 8]],
    "the correction stays"
  );
});

test("reopenNpcHitDefense restores pending review with paid dice and records the reopening audit trail", () => {
  const c = check(),
    paid = addNpcHitDefenseDie(start(c), c, boost("a", [2])),
    outcome = npcHitDefenseOutcome(paid, c),
    snapshot = npcDefenseFinalizedSnapshot(
      { ...paid, state: "finalizing", final: outcome, reviewerId: "gc" },
      c,
      "Attack"
    ),
    finalizedCheck = {
      ...c,
      successConfirmed: outcome.hit,
      attackResolution: outcome,
      gcPostHitDefense: outcome.gcDefenseBoost
    },
    reopened = reopenNpcHitDefense(snapshot, finalizedCheck, { by: "gc", reason: " Missed cover bonus " });
  assert.equal(reopened.state, "pending");
  assert.deepEqual(reopened.boosts, paid.boosts);
  assert.deepEqual(reopened.reopenings, [{ defense: 17, hit: true, by: "gc", reason: "Missed cover bonus" }]);
  assert.deepEqual(npcHitDefenseOutcome(reopened, c).gcDefenseBoost.reopenings, reopened.reopenings);
  assert.throws(() => reopenNpcHitDefense(null, finalizedCheck, { by: "gc", reason: "x" }), /from before the hit/);
  assert.throws(() => reopenNpcHitDefense(snapshot, finalizedCheck, { by: "gc", reason: " " }), /why/);
  assert.throws(
    () => reopenNpcHitDefense(snapshot, { ...finalizedCheck, resolved: true }, { by: "gc", reason: "x" }),
    /finished or replaced/
  );
  assert.throws(
    () => reopenNpcHitDefense(snapshot, { ...finalizedCheck, superseded: true }, { by: "gc", reason: "x" }),
    /finished or replaced/
  );
  assert.throws(
    () => reopenNpcHitDefense(snapshot, { ...finalizedCheck, coverAwaiting: { id: "cov" } }, { by: "gc", reason: "x" }),
    /Cover-intercepted/
  );
  assert.throws(
    () => reopenNpcHitDefense(snapshot, { ...finalizedCheck, criticalSuccess: true }, { by: "gc", reason: "x" }),
    /activated critical/
  );
  assert.throws(() => npcHitDefenseOutcome({ ...reopened, reopenings: [{ defense: -1 }] }, c), /reopenings/);
});

function giveFlatFooted(ctx) {
  // Give the mock NPC an actual flat-footed ActiveEffect so withUndo + applyUndo exercise the full round-trip.
  const effectList = [
    {
      id: "ff1",
      _id: "ff1",
      name: "Flat-footed",
      statuses: new Set(["flat-footed"]),
      toObject() {
        return { _id: this._id, name: this.name, statuses: [...this.statuses] };
      }
    }
  ];
  const syncStatuses = () => {
    ctx.npc.statuses = new Set(effectList.flatMap(e => [...e.statuses]));
  };
  ctx.npc.effects = Object.assign(effectList, {
    get: id => effectList.find(e => e.id === id)
  });
  ctx.npc.deleteEmbeddedDocuments = async (_type, ids) => {
    for (const id of ids) {
      const idx = effectList.findIndex(e => e.id === id);
      if (idx >= 0) effectList.splice(idx, 1);
    }
    syncStatuses();
  };
  ctx.npc.createEmbeddedDocuments = async (_type, rows) => {
    for (const row of rows)
      effectList.push({
        id: row._id,
        _id: row._id,
        name: row.name,
        statuses: new Set(row.statuses ?? []),
        toObject() {
          return { _id: this._id, name: this.name, statuses: [...this.statuses] };
        }
      });
    syncStatuses();
  };
  ctx.npc.toObject = () => ({ system: structuredClone(ctx.npc.system) });
  syncStatuses();
}

test("the GC reopens a finalized NPC Defense decision, undoes hit settlement, corrects Defense and keeps paid dice", async () => {
  const ctx = appContext();
  ctx.attack.flags.spycraft2.rawTotal = 16;
  ctx.attack.flags.spycraft2.effectiveTotal = 16;
  ctx.original = {
    ...ctx.original,
    total: 16,
    ...attackOutcome({ total: 16, defense: 10 })
  };
  giveFlatFooted(ctx);

  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await boostNpcHitDefense(ctx.attack);
  assert.equal(appSettings.gcActionDice.value, 9);
  const firstFinal = await finish(ctx);
  assert.equal(firstFinal.defense, 13);
  assert.equal(firstFinal.hit, true);
  assert.equal(ctx.npc.statuses.has("flat-footed"), false, "hit settlement cleared flat-footed");
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending, undefined);
  assert.ok(ctx.attack.flags.spycraft2.npcDefenseFinalized);

  // Reopen the finalized decision without losing the paid die.
  const reopened = await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  assert.equal(reopened.state, "pending");
  assert.equal(appSettings.gcActionDice.value, 9, "paid die stays paid");
  assert.equal(appRng, 1, "no new die rolled");
  assert.deepEqual(reopened.boosts[0].rolls, [3]);
  assert.equal(ctx.attack.flags.spycraft2.gcPostHitDefense, undefined);
  assert.equal(ctx.attack.flags.spycraft2.attackResolution, undefined);
  assert.equal(ctx.attack.flags.spycraft2.successConfirmed, undefined);
  assert.equal(ctx.npc.statuses.has("flat-footed"), true, "flat-footed restored when hit settlement was undone");

  // Correct Defense and finalize again: both correction and reopening history stay on gcPostHitDefense.
  await fixNpcHitDefense(ctx.attack, { defense: 14, reason: "Half cover applies" });
  const secondFinal = await finish(ctx);
  assert.equal(secondFinal.defense, 17);
  assert.equal(secondFinal.hit, false);
  assert.equal(ctx.npc.statuses.has("flat-footed"), true, "miss leaves flat-footed intact");
  assert.equal(ctx.attack.flags.spycraft2.gcPostHitDefense.total, 3);
  assert.equal(ctx.attack.flags.spycraft2.gcPostHitDefense.corrections[0].defense, 14);
  assert.equal(ctx.attack.flags.spycraft2.gcPostHitDefense.reopenings[0].reason, "Cover was omitted");
});

test("whether the NPC's turn has started since a hit is read from the combat's turn order", () => {
  const npc = { uuid: "Actor.npc" },
    other = { uuid: "Actor.other" },
    combat = { uuid: "Combat.c", started: true, round: 2, turn: 0, turns: [{ actor: other }, { actor: npc }] };
  game.combats = [combat];
  const mark = { combatUuid: "Combat.c", round: 2, turn: 0 };
  assert.equal(turnStartedSince(null, npc), false, "no mark: not in combat at the hit");
  assert.equal(turnStartedSince(mark, npc), false, "same turn");
  combat.turn = 1;
  assert.equal(turnStartedSince(mark, npc), true, "the NPC's turn came next");
  assert.equal(turnStartedSince({ ...mark, turn: 1 }, npc), false, "hit during the NPC's own turn");
  combat.round = 3;
  combat.turn = 0;
  assert.equal(turnStartedSince({ ...mark, turn: 1 }, npc), false, "a new round, but not the NPC's turn yet");
  combat.turn = 1;
  assert.equal(turnStartedSince({ ...mark, turn: 1 }, npc), true, "the NPC's next turn");
  assert.equal(turnStartedSince(mark, { uuid: "Actor.absent" }), false, "not a combatant");
  combat.started = false;
  assert.equal(turnStartedSince(mark, npc), true, "the fight has ended");
  // A roster change since the hit: the saved position no longer lines up, so the GC decides.
  const third = { uuid: "Actor.third" },
    roster = {
      uuid: "Combat.r",
      started: true,
      round: 1,
      turn: 0,
      turns: [
        { id: "a", actor: other },
        { id: "n", actor: npc },
        { id: "t", actor: third }
      ]
    };
  game.combats = [roster];
  game.combat = roster;
  const marked = combatTurnMark();
  assert.deepEqual(marked.order, ["a", "n", "t"]);
  roster.turn = 2;
  assert.equal(turnStartedSince(marked, npc), true, "the NPC acted");
  roster.turns.shift();
  roster.turn = 1;
  assert.equal(turnStartedSince(marked, npc), true, "still true after the first combatant leaves");
  delete game.combat;
  game.combats = [];
});

test("reopening after the NPC's own turn has come leaves flat-footed off", async () => {
  const ctx = appContext();
  ctx.attack.flags.spycraft2.rawTotal = 16;
  ctx.attack.flags.spycraft2.effectiveTotal = 16;
  ctx.original = { ...ctx.original, total: 16, ...attackOutcome({ total: 16, defense: 10 }) };
  giveFlatFooted(ctx);
  const combat = {
    uuid: "Combat.c",
    started: true,
    round: 1,
    turn: 0,
    turns: [{ actor: ctx.attacker }, { actor: ctx.npc }]
  };
  combat.combatants = combat.turns;
  game.combats = [combat];
  game.combat = combat;
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await finish(ctx);
  assert.equal(ctx.npc.statuses.has("flat-footed"), false, "the hit cleared flat-footed");
  assert.deepEqual(ctx.attack.flags.spycraft2.npcDefenseFinalized.turnMark, {
    combatUuid: "Combat.c",
    round: 1,
    turn: 0,
    order: [null, null]
  });
  combat.turn = 1;
  await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending.state, "pending");
  assert.equal(ctx.npc.statuses.has("flat-footed"), false, "its own turn would have ended it anyway");
  game.combats = [];
  delete game.combat;
});

async function finalizedHit({ flatFooted = false, countContext = null } = {}) {
  const ctx = appContext();
  if (countContext) ctx.attack.flags.spycraft2.countContext = countContext;
  ctx.attack.flags.spycraft2.rawTotal = 16;
  ctx.attack.flags.spycraft2.effectiveTotal = 16;
  ctx.original = { ...ctx.original, total: 16, ...attackOutcome({ total: 16, defense: 10 }) };
  if (flatFooted) giveFlatFooted(ctx);
  else ctx.npc.statuses = new Set();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await finish(ctx);
  return ctx;
}

test("reopening checks eligibility before asking for a reason", async () => {
  const ctx = await finalizedHit();
  let asked = false;
  foundry.applications.api.DialogV2.input = async () => ((asked = true), null);
  ctx.attack.flags.spycraft2.damageApplicationStarted = true;
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack), /Damage already started/);
  assert.equal(asked, false);
  delete ctx.attack.flags.spycraft2.damageApplicationStarted;
  ctx.attack.flags.spycraft2.flatFootedEnd = { state: "review" };
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Try" }), /queued flat-footed removal/);
  ctx.attack.flags.spycraft2.flatFootedEnd = { state: "waiting" };
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Try" }), /removal on this attack finish/);
  delete ctx.attack.flags.spycraft2.flatFootedEnd;
  game.messages.push({
    id: "d",
    uuid: "ChatMessage.d",
    flags: {
      spycraft2: { gcDefenseDelivery: { actorUuid: ctx.npc.uuid, attackUuid: ctx.attack.uuid, state: "rolling" } }
    }
  });
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Try" }), /pending Defense die/);
  game.messages.pop();
  assert.equal(ctx.attack.flags.spycraft2.npcDefenseReopening, undefined, "nothing was marked");
});

test("a failed flat-footed restore keeps the mark and hands the condition to the GC", async () => {
  const ctx = await finalizedHit({ flatFooted: true });
  ctx.npc.createEmbeddedDocuments = async () => {
    throw Error("effect write failed");
  };
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" }), /Set it by hand/);
  assert.ok(ctx.attack.flags.spycraft2.gcPostHitDefense, "still finalized");
  assert.equal(ctx.attack.flags.spycraft2.npcDefenseReopening.flatFootedByHand, true, "kept for the GC");
  const warnings = [];
  ui.notifications.warn = text => warnings.push(text);
  const reopened = await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  assert.equal(reopened.state, "pending");
  assert.match(warnings.join(" "), /flat-footed again/);
});

test("reopening clears a damage ledger that only holds cancelled rolls", async () => {
  const ctx = await finalizedHit();
  ctx.attacker.flags = {
    spycraft2: { attackDamageHits: { [ctx.attack.id]: { legacyUsed: 0, slots: [{ state: "cancelled" }] } } }
  };
  ctx.attacker.update = async function (change) {
    patchDoc(this, change);
  };
  await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  assert.equal(ctx.attacker.flags.spycraft2.attackDamageHits[ctx.attack.id], undefined);
});

test("a reopening cut off part-way blocks new damage and resumes on the next try", async () => {
  const ctx = await finalizedHit();
  const update = ctx.attack.update;
  let failFinal = true;
  ctx.attack.update = async function (change) {
    if (failFinal && Object.hasOwn(change, "flags.spycraft2.npcDefensePending")) {
      failFinal = false;
      throw Error("lost write");
    }
    return update.call(this, change);
  };
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" }), /lost write/);
  assert.equal(ctx.attack.flags.spycraft2.npcDefenseReopening.reason, "Cover was omitted");
  const { acquireDamageHit } = await import("../module/documents/actor/damage-hits.mjs");
  const reserve = acquireDamageHit({
    checkKind: "damage",
    actor: ctx.attacker,
    options: { sourceAttack: { uuid: ctx.attack.uuid } }
  });
  await assert.rejects(
    reserve(async () => null),
    /reopening this attack/
  );
  const reopened = await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  assert.equal(reopened.state, "pending");
  assert.equal(ctx.attack.flags.spycraft2.npcDefenseReopening, undefined, "the mark is cleared with the reopening");
});

test("the GC can give up a stuck reopening and keep the hit", async () => {
  const ctx = await finalizedHit();
  await assert.rejects(cancelNpcHitDefenseReopening(ctx.attack), /no unfinished/);
  ctx.attack.flags.spycraft2.npcDefenseReopening = { by: "gc", reason: "Cover was omitted" };
  game.user.isGM = false;
  await assert.rejects(cancelNpcHitDefenseReopening(ctx.attack), /GC decides/);
  game.user.isGM = true;
  await cancelNpcHitDefenseReopening(ctx.attack);
  assert.equal(ctx.attack.flags.spycraft2.npcDefenseReopening, undefined);
  assert.ok(ctx.attack.flags.spycraft2.gcPostHitDefense, "the hit stays finalized");
});

test("an Undo card passed over by one reopening is not used by the next", async () => {
  const ctx = appContext();
  ctx.attack.flags.spycraft2.rawTotal = 16;
  ctx.attack.flags.spycraft2.effectiveTotal = 16;
  ctx.original = { ...ctx.original, total: 16, ...attackOutcome({ total: 16, defense: 10 }) };
  giveFlatFooted(ctx);
  const combat = {
    uuid: "Combat.c",
    started: true,
    round: 1,
    turn: 0,
    turns: [{ actor: ctx.attacker }, { actor: ctx.npc }]
  };
  combat.combatants = combat.turns;
  game.combats = [combat];
  game.combat = combat;
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await finish(ctx);
  combat.turn = 1;
  await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  await fixNpcHitDefense(ctx.attack, { defense: 17, reason: "Half cover applies" });
  assert.equal((await finish(ctx)).hit, false);
  // Finalized again during the NPC's own turn: no turn has started since this finalization.
  await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Check again" });
  assert.equal(ctx.npc.statuses.has("flat-footed"), false, "the earlier hit's card belongs to the first finalization");
  assert.equal(ctx.undo().flags.spycraft2.undo.done, false);
  game.combats = [];
  delete game.combat;
});

test("a Gunplay withdrawal refused by a lock keeps the reopening unfinished", async () => {
  const ctx = await finalizedHit();
  const key = "trigger-gunplayCount";
  ctx.attacker.flags = {
    spycraft2: { countShifts: { [key]: { actorUuid: ctx.attacker.uuid, state: "recorded", id: "row1" } } }
  };
  ctx.attacker.update = async function (change) {
    patchDoc(this, change);
  };
  ctx.attack.flags.spycraft2.gunplayCount = { amount: 2, receiptKey: key };
  const { ResourceLockedError } = await import("../module/services/transactions.mjs");
  game.ready = true;
  game.spycraft2 = {
    resourceLocks: {
      // Another client holds the attacker alone, just while the Count is withdrawn.
      run: (actors, work) => {
        if (actors.length === 1) throw new ResourceLockedError("busy");
        return work();
      }
    }
  };
  try {
    await assert.rejects(
      reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" }),
      /could not be withdrawn yet/
    );
  } finally {
    game.ready = false;
    delete game.spycraft2;
  }
  assert.equal(ctx.attacker.flags.spycraft2.countShifts[key].state, "recorded");
  assert.ok(ctx.attack.flags.spycraft2.npcDefenseReopening, "the mark stays for a retry");
  assert.ok(ctx.attack.flags.spycraft2.npcDefenseFinalized, "the hit is not reopened");
  assert.deepEqual(ctx.attack.flags.spycraft2.gunplayCount, { amount: 2, receiptKey: key });
});

test("reopening returns this roll's weapon effects to the pending outcome, and puts them back if the write fails", async () => {
  const ctx = await finalizedHit();
  const calls = [];
  let restoredWeapon = 0;
  ctx.attacker.syncRollErrorEffect = async (check, messageId) => {
    calls.push({ successConfirmed: check.successConfirmed, messageId });
    return async () => restoredWeapon++;
  };
  const update = ctx.attack.update;
  let fail = true;
  ctx.attack.update = async function (change) {
    if (fail && Object.hasOwn(change, "flags.spycraft2.npcDefensePending")) {
      fail = false;
      throw Error("lost write");
    }
    return update.call(this, change);
  };
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" }), /lost write/);
  assert.deepEqual(calls, [{ successConfirmed: undefined, messageId: ctx.attack.uuid }]);
  assert.equal(restoredWeapon, 1, "the weapon is put back with the failed write");
  await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  assert.equal(calls.length, 2);
  assert.equal(restoredWeapon, 1);
});

test("keeping the hit while a reopening is still running stops that reopening", async () => {
  const ctx = await finalizedHit({ flatFooted: true });
  const create = ctx.npc.createEmbeddedDocuments;
  ctx.npc.createEmbeddedDocuments = async function (...args) {
    // The GC keeps the hit while flat-footed is being put back.
    await cancelNpcHitDefenseReopening(ctx.attack);
    return create.apply(this, args);
  };
  await assert.rejects(
    reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" }),
    /stopped or taken over/
  );
  assert.ok(ctx.attack.flags.spycraft2.gcPostHitDefense, "the finalized hit stands");
  assert.equal(ctx.attack.flags.spycraft2.npcDefensePending, undefined);
  assert.equal(ctx.attack.flags.spycraft2.npcDefenseReopening, undefined);
});

test("reopening frees an undone Gunplay Count claim and warns when one was reviewed by hand", async () => {
  for (const state of ["undone", "reviewed"]) {
    const ctx = await finalizedHit();
    const key = "trigger-gunplayCount";
    ctx.attacker.flags = {
      spycraft2: { countShifts: { [key]: { actorUuid: ctx.attacker.uuid, state, id: "row1" } } }
    };
    ctx.attacker.update = async function (change) {
      patchDoc(this, change);
    };
    ctx.attack.flags.spycraft2.gunplayCount = { amount: 2, receiptKey: key };
    const warnings = [];
    ui.notifications.warn = text => warnings.push(text);
    await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
    assert.equal(ctx.attack.flags.spycraft2.gunplayCount, undefined);
    if (state === "undone") {
      assert.equal(ctx.attacker.flags.spycraft2.countShifts[key], undefined, "the trigger can shift the Count again");
      assert.deepEqual(warnings, []);
    } else {
      assert.equal(ctx.attacker.flags.spycraft2.countShifts[key].state, "reviewed");
      assert.match(warnings[0], /reviewed by hand/);
    }
  }
});

test("reopening finds a Gunplay claim from the attack's trigger when the card's marker is missing", async () => {
  const ctx = await finalizedHit({ countContext: { triggerId: "trig1" } });
  const key = "trig1-gunplayCount";
  ctx.attacker.flags = {
    spycraft2: {
      countShifts: { [key]: { actorUuid: ctx.attacker.uuid, sourceUuid: ctx.attack.uuid, state: "undone", id: "r" } }
    }
  };
  ctx.attacker.update = async function (change) {
    patchDoc(this, change);
  };
  await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  assert.equal(ctx.attacker.flags.spycraft2.countShifts[key], undefined, "the claim was found and freed");
});

test("a flat-footed removal with no Undo card is handed to the GC", async () => {
  const ctx = await finalizedHit({ flatFooted: true });
  assert.equal(ctx.attack.flags.spycraft2.npcDefenseFinalized.targetFlatFooted, true);
  for (const m of game.messages)
    if (m.flags?.spycraft2?.undo?.flatFootedEndAttackUuid) m.flags.spycraft2.undo.done = true;
  const warnings = [];
  ui.notifications.warn = text => warnings.push(text);
  await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Cover was omitted" });
  assert.match(warnings.join(" "), /cannot be put back automatically/);
});

test("a reopened finalized decision keeps its paid die's Undo and preserves reopening history", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await boostNpcHitDefense(ctx.attack);
  await finish(ctx);
  await reopenNpcHitDefenseDecision(ctx.attack, { reason: "Wrong target Defense" });
  await applyUndo(ctx.undo());
  const pending = ctx.attack.flags.spycraft2.npcDefensePending;
  assert.equal(pending.boosts.length, 0, "paid die undone cleanly after reopening");
  assert.equal(appSettings.gcActionDice.value, 10, "GC die returned");
  assert.equal(pending.reopenings.length, 1, "reopening history preserved");
  assert.equal(pending.reopenings[0].reason, "Wrong target Defense");
});

test("reopening a finalized decision refuses after damage, replacement attacks, non-GC users, or missing snapshots", async () => {
  const ctx = appContext();
  await beginNpcDefenseReview(ctx.attack, ctx.attacker, ctx.npc, ctx.original);
  await boostNpcHitDefense(ctx.attack);
  await finish(ctx);

  // Non-GC refused
  game.user.isGM = false;
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Try" }), /GC decides/);
  game.user.isGM = true;

  // Damage started refused
  ctx.attack.flags.spycraft2.damageApplicationStarted = true;
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Try" }), /Damage already started/);
  delete ctx.attack.flags.spycraft2.damageApplicationStarted;

  // Replacement attack refused
  const replacement = {
    id: "rep",
    uuid: "ChatMessage.rep",
    flags: { spycraft2: { npcDefenseReroll: { sourceAttackUuid: ctx.attack.uuid } } }
  };
  game.messages.push(replacement);
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Try" }), /replacement attack/);
  game.messages.pop();

  // Missing pre-settlement snapshot refused
  const saved = ctx.attack.flags.spycraft2.npcDefenseFinalized;
  delete ctx.attack.flags.spycraft2.npcDefenseFinalized;
  await assert.rejects(reopenNpcHitDefenseDecision(ctx.attack, { reason: "Try" }), /from before the hit/);
  ctx.attack.flags.spycraft2.npcDefenseFinalized = saved;
});
