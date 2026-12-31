import test from "node:test";
import assert from "node:assert/strict";

import {
  CARD_LIFECYCLE_STAGES,
  isLegalCardTransition,
  nextCardStep,
  validateBoostDefenseTiming,
  validateTurnTransition
} from "../module/apps/chat-controls.mjs";
import { quickDefensePlan, openDefenseInputPrompt } from "../module/apps/incoming-defense.mjs";
import { reportIncomingDefense, targetResponseControls } from "../module/apps/target-response.mjs";
import { registerRelay } from "../module/apps/gc-relay.mjs";
import {
  clearInlineCoverPicks,
  evaluateQuickSneakAttack,
  getInlineCoverPick,
  pickCombinedCoverStruck,
  reconcileResolveDefense,
  resolveCoverPlan,
  scheduleUntargetedAttackRedraw,
  setInlineCoverPick
} from "../module/apps/damage-application.mjs";
import { rollPipeline } from "../module/rules/roll-pipeline.mjs";
import { incomingDefensePlan } from "../module/rules/defense.mjs";
import { MODIFIER_IDS } from "../module/rules/attack-defense-ledger.mjs";
import { damageBoostEligibility } from "../module/rules/damage-types.mjs";

function makeAgent(overrides = {}) {
  const { system = {}, ...rest } = overrides;
  return {
    id: rest.id ?? "agent-1",
    uuid: rest.uuid ?? "Actor.agent-1",
    name: rest.name ?? "Agent Fox",
    type: "agent",
    isOwner: rest.isOwner ?? true,
    visible: rest.visible ?? true,
    flags: rest.flags ?? {},
    items: rest.items ?? [],
    testUserPermission: rest.testUserPermission ?? (() => rest.isOwner ?? true),
    system: {
      careerLevel: 5,
      sizeModifier: 0,
      cqbRange: 30,
      abilities: {
        dex: { mod: 2 },
        str: { mod: 1 },
        con: { mod: 1 },
        int: { mod: 0 },
        wis: { mod: 0 },
        cha: { mod: 0 }
      },
      defense: { total: 15, dexterity: 2, dodgeBonuses: 2, dodgeLost: 0, vulnerable: false },
      activeFeatNames: [],
      conditionContext: {},
      classes: [],
      ...system
    },
    ...rest
  };
}

function makeNpc(overrides = {}) {
  const { system = {}, ...rest } = overrides;
  return makeAgent({
    id: "npc-1",
    uuid: "Actor.npc-1",
    name: "Syndicate Sniper",
    type: "npc",
    isOwner: false,
    visible: false,
    hasPlayerOwner: false,
    testUserPermission: () => false,
    ...rest,
    system: {
      careerLevel: 6,
      defense: { total: 14, dexterity: 1, dodgeBonuses: 1, dodgeLost: 0, vulnerable: false },
      ...system
    }
  });
}

const hitCheck = (ctx = {}, hits = 1) => ({
  successConfirmed: true,
  attackResolution: { hit: true, hits },
  attackContext: { targetFlanked: true, targetVitalsConfirmed: true, ...ctx }
});

// W3.1(a): nextCardStep() State Machine & Turn Safeguards

test("W3.1(a): card lifecycle state machine enforces legal forward transitions", () => {
  assert.deepEqual(CARD_LIFECYCLE_STAGES, [
    "pending-defense",
    "reactions",
    "resolve",
    "threat-or-error",
    "damage",
    "apply",
    "required-saves",
    "finish",
    "undo"
  ]);
  for (const [from, to, ok] of [
    ["pending-defense", "resolve", true],
    ["resolve", "damage", true],
    ["damage", "apply", true],
    ["apply", "required-saves", true],
    ["finish", "undo", true],
    ["damage", "pending-defense", false],
    ["apply", "resolve", false],
    ["undo", "finish", false]
  ]) {
    assert.equal(isLegalCardTransition(from, to), ok);
  }
});

test("W3.1(a): Boost Defense timing is restricted strictly to round start (p.62)", () => {
  for (const [arg, ok] of [
    [{ roundStart: true }, true],
    [{ phase: "round-start" }, true],
    [{ roundStart: false }, false],
    [{ combat: { started: true, turn: 2 } }, false],
    [{ combat: { started: true, turn: 0 } }, true]
  ]) {
    assert.equal(validateBoostDefenseTiming(arg).allowed, ok);
  }
});

test("W3.1(a): validateTurnTransition enforces combat stamp, revision, surrender, Give back, Previous turn, Delay/Ready", () => {
  const combat = { id: "combat-1", started: true, round: 2, turn: 1, flags: { spycraft2: { turnRevision: 4 } } };
  for (const [opts, key, expected] of [
    [{ combatStamp: { id: "combat-1", round: 1, turn: 1 } }, "code", "stale-combat"],
    [{ expectedRevision: 3 }, "code", "stale-revision"],
    [{ action: "endTurn", unusedHalfActions: 1, surrenderConfirmed: false }, "code", "confirm-surrender"],
    [{ action: "endTurn", unusedHalfActions: 1, surrenderConfirmed: true }, "allowed", true],
    [{ action: "previousTurn", user: { isGM: false } }, "code", "gc-only"],
    [{ action: "previousTurn", user: { isGM: true } }, "allowed", true],
    [{ action: "giveBack", hasPriorTransfer: false }, "code", "no-prior-turn"],
    [{ action: "giveBack", hasPriorTransfer: true }, "allowed", true],
    [{ action: "delay", unableToAct: true }, "code", "unable-to-act"],
    [{ action: "nextTurn", pendingOwnerDecision: true, handoff: false }, "code", "waiting-owner"],
    [{ action: "nextTurn", pendingOwnerDecision: true, gcException: true }, "allowed", true]
  ]) {
    assert.equal(validateTurnTransition(combat, opts)[key], expected);
  }
});

test("W3.1(a): nextCardStep() is DOM-independent and never bypasses an outstanding owner Defense decision", async t => {
  const priorFromUuid = globalThis.fromUuidSync;
  const priorGame = globalThis.game;
  t.after(() => {
    globalThis.fromUuidSync = priorFromUuid;
    globalThis.game = priorGame;
  });

  const playerUser = { id: "u-player", isGM: false, active: true };
  const gcUser = { id: "u-gc", isGM: true, active: true };
  const attacker = makeNpc({ uuid: "Actor.attacker", isOwner: true });
  const defender = makeAgent({
    uuid: "Actor.defender",
    name: "Agent Vega",
    isOwner: true,
    testUserPermission: u => u?.id === playerUser.id
  });
  globalThis.fromUuidSync = uuid => (uuid === defender.uuid ? defender : uuid === attacker.uuid ? attacker : null);
  globalThis.game = {
    user: gcUser,
    users: [playerUser, gcUser],
    actors: [attacker, defender],
    settings: { get: () => false }
  };

  const msg = {
    id: "msg-1",
    uuid: "ChatMessage.msg-1",
    visible: true,
    isContentVisible: true,
    isAuthor: true,
    speaker: { alias: "Syndicate Sniper" },
    flags: {
      spycraft2: {
        actorUuid: attacker.uuid,
        weaponUuid: "Item.wpn-1",
        checkKind: "attack",
        rawTotal: 19,
        effectiveTotal: 19,
        operationRevision: 2,
        defenseResponsePending: { targetUuid: defender.uuid, state: "waiting" },
        attackContext: {
          targetActorUuid: defender.uuid,
          target: { tokenUuid: "Scene.s1.Token.t2" }
        }
      }
    }
  };

  // GC viewer is blocked with waiting-owner without explicit handoff or GC exception.
  const gcStep = nextCardStep(msg, { user: gcUser });
  assert.deepEqual(
    [gcStep.permission, gcStep.operation, gcStep.targetTokenUuid, gcStep.expectedRevision],
    ["waiting-owner", "pending-defense", "Scene.s1.Token.t2", 2]
  );

  // Stale expectedRevision is blocked.
  const staleStep = nextCardStep(msg, { user: playerUser, expectedRevision: 1 });
  assert.deepEqual([staleStep.permission, staleStep.operation], ["blocked", "stale"]);

  // Player viewer gets allowed pending-defense step (player does not own the NPC attacker).
  globalThis.game.user = playerUser;
  attacker.isOwner = false;
  msg.isAuthor = false;
  const playerStep = nextCardStep(msg, { user: playerUser });
  assert.deepEqual([playerStep.permission, playerStep.operation], ["allowed", "pending-defense"]);
  assert.match(playerStep.label, /Send Defense 15/);

  // incomingDefense submissionSeq advances card revision so prior expectedRevision is blocked as stale.
  msg.flags.spycraft2.incomingDefense = { targetUuid: defender.uuid, total: 16, submissionSeq: 1 };
  const seqStale = nextCardStep(msg, { user: playerUser, expectedRevision: 2 });
  assert.equal(seqStale.permission, "blocked");
  assert.match(seqStale.reason, /changed/i);
});

// W3.1(b): 1-Click Send Defense N & Hidden Attacker-Feat Privacy

test("W3.1(b): Send Defense N is eligible with zero open inputs and NEVER hidden by hidden attacker-side feats", () => {
  const playerUser = { id: "u-player", isGM: false, active: true };
  const defender = makeAgent({ name: "Agent Lane" });
  const hiddenAttacker = makeNpc({
    uuid: "Actor.hidden-sniper",
    isOwner: false,
    visible: false,
    testUserPermission: () => false,
    system: {
      activeFeatNames: ["CQB Supremacy", "Sharpshooter Basics"],
      combatStance: { key: "circling" },
      classLevels: { counterterrorist: 7 }
    }
  });

  const plan = quickDefensePlan(
    defender,
    { attackerUuid: hiddenAttacker.uuid, attackerName: "Unknown Shooter", sceneryCover: 0, coverStatus: "known" },
    { actors: [defender, hiddenAttacker], user: playerUser }
  );
  assert.equal(plan.eligible, true);
  assert.equal(plan.openInputs.length, 0);
  assert.equal(plan.plan.total, 15);
});

test("W3.1(b): open defender-side conditional inputs hide Send Defense N and make Adjust… primary naming them", async t => {
  const priorFromUuid = globalThis.fromUuidSync;
  const priorGame = globalThis.game;
  t.after(() => {
    globalThis.fromUuidSync = priorFromUuid;
    globalThis.game = priorGame;
  });

  const playerUser = { id: "u-player", isGM: false, active: true };
  const defender = makeAgent({
    uuid: "Actor.def-open",
    name: "Agent Rook",
    system: {
      activeFeatNames: ["Dueling Basics", "Staff Basics"],
      combatStance: { version: 1, id: "s1", key: "whirling" },
      duelingBasics: { opponentUuid: "Actor.foe", opponentName: "Foe" },
      weaponSpecialist: { abilities: ["Foibles"], proficiencies: ["handgun"] }
    }
  });

  const checkOpen = quickDefensePlan(
    defender,
    { sceneryCover: 0, coverStatus: "known", damageType: "laser", securityDevice: true, homeTurfCover: true },
    { actors: [defender], user: playerUser }
  );
  assert.equal(checkOpen.eligible, false);
  const ids = checkOpen.openInputs.map(i => i.id);
  for (const id of ["dueling", "stance", "foibles", "laserDamage", "securityDevice", "terrainCover"]) {
    assert.ok(ids.includes(id));
  }
  assert.match(openDefenseInputPrompt(checkOpen.openInputs), /^Check: /);

  // Unknown map cover also blocks 1-click Send Defense N.
  const plainDefender = makeAgent({ uuid: "Actor.plain-def", name: "Agent Plain" });
  const unknownCover = quickDefensePlan(
    plainDefender,
    { coverStatus: "unknown" },
    { actors: [plainDefender], user: playerUser }
  );
  assert.equal(unknownCover.eligible, false);
  assert.ok(unknownCover.openInputs.some(i => i.id === "unknownCover"));

  // Attack-time flat-footed status & laser dodge removal (15 - 2 dex - 2 dodge = 11).
  const laserPlan = quickDefensePlan(
    plainDefender,
    { sceneryCover: 0, coverStatus: "known", damageType: "laser", flatFootedAtAttack: true },
    { actors: [plainDefender], user: playerUser }
  );
  assert.deepEqual([laserPlan.plan.total, laserPlan.plan.flatFooted], [11, true]);

  // Target response controls emit Send Defense N (omitting "0 half actions, 0 dice") beside Adjust… when clean.
  globalThis.fromUuidSync = uuid => (uuid === plainDefender.uuid ? plainDefender : null);
  globalThis.game = { user: playerUser, users: [playerUser], actors: [plainDefender] };
  const msg = {
    id: "m-def",
    uuid: "ChatMessage.m-def",
    speaker: { alias: "Guard 1" },
    flags: {
      spycraft2: {
        actorUuid: "Actor.guard",
        checkKind: "attack",
        effectiveTotal: 16,
        attackContext: { targetActorUuid: plainDefender.uuid }
      }
    }
  };
  const controls = targetResponseControls({ message: msg, check: msg.flags.spycraft2, user: playerUser });
  assert.deepEqual(
    [controls[0].id, controls[0].emphasis, controls[1].id, controls[1].label],
    ["targetSendDefense", "primary", "targetCheckDefense", "Adjust…"]
  );
  assert.match(controls[0].label, /Send Defense 15 \(Guard 1\)/);
  assert.doesNotMatch(controls[0].label, /0 half actions/i);
});

// W3.1(c): Inline Cover on Resolve & Net-Delta Reconciliation

test("W3.1(c): resolveCoverPlan takes max(wall, Region), caps personal+scenery at Total, applies attacker reductions to partial only", () => {
  // Scenery = max(wall=1, region=2) = 2 (never 1+2=3). Combined with personal=1 -> 3 (Three-quarters).
  const combined = resolveCoverPlan({
    personalCover: 1,
    sceneryWallCover: 1,
    sceneryRegionCover: 2,
    coverStatus: "known"
  });
  assert.equal(combined.blocked, false);
  assert.equal(combined.plan.sceneryCover, 2);
  assert.equal(combined.plan.personalCover, 1);
  assert.equal(combined.plan.grade, 3);
  assert.equal(combined.plan.defenseBonus, 6);
  assert.deepEqual(combined.combinedCover?.struckOptions, ["personal", "scenery", "both"]);

  // Precision Takedown II reduces partial cover (grade 3 -> grade 1), never Total cover (grade 4 stays 4).
  const ctAttacker = makeAgent({ system: { classLevels: { counterterrorist: 7 } } });
  const reducedPartial = resolveCoverPlan({
    personalCover: 1,
    sceneryWallCover: 2,
    attacker: ctAttacker,
    opponentConfirmed: true
  });
  assert.equal(reducedPartial.plan.baseGrade, 3);
  assert.equal(reducedPartial.plan.grade, 1);
  assert.equal(reducedPartial.plan.precisionReduction, 2);

  const totalCover = resolveCoverPlan({
    personalCover: 2,
    sceneryWallCover: 2,
    attacker: ctAttacker,
    opponentConfirmed: true
  });
  assert.equal(totalCover.plan.grade, 4);
  assert.equal(totalCover.plan.requiresPenetration, true);
  assert.equal(totalCover.plan.precisionReduction, 0);

  // Unknown map cover blocks 1-click Resolve UNLESS a known source already gives Total cover.
  const blockedUnknown = resolveCoverPlan({ personalCover: 1, coverStatus: "unknown" });
  assert.equal(blockedUnknown.blocked, true);
  assert.equal(blockedUnknown.status, "unknown");
  assert.equal(resolveCoverPlan({ personalCover: 4, coverStatus: "unknown" }).blocked, false);

  // Reported wall cover grade 1 never suppresses a stronger Region cover grade 3.
  const regionStronger = resolveCoverPlan({
    personalCover: 0,
    sceneryWallCover: 1,
    sceneryRegionCover: 3,
    coverStatus: "known"
  });
  assert.equal(regionStronger.plan.sceneryCover, 3);
  assert.equal(regionStronger.plan.grade, 3);

  // Sharpshooter Basics still reduces partial cover when CQB Supremacy is also present but distance is unknown.
  const sharpAndCqb = makeAgent({
    system: { activeFeatNames: ["Sharpshooter Basics", "CQB Supremacy"], cqbRange: 30 }
  });
  const sharpNoDist = resolveCoverPlan({
    personalCover: 0,
    sceneryWallCover: 2,
    ranged: true,
    attacker: sharpAndCqb,
    attackerWeapon: { system: { proficiency: "handgun", range: 20 } },
    distanceFeet: undefined,
    opponentConfirmed: true
  });
  assert.equal(sharpNoDist.plan.sharpshooterReduction, 1);
  assert.equal(sharpNoDist.plan.grade, 1);

  assert.deepEqual(
    [0.1, 0.5, 0.9].map(v => pickCombinedCoverStruck(() => v)),
    ["personal", "scenery", "both"]
  );
});

test("W3.1(c): reconcileResolveDefense applies net delta only so reported Defense cover is never double-added", () => {
  const reportedDefense = {
    targetUuid: "Actor.target",
    total: 19,
    cover: 2,
    coverBonus: 4,
    includedModifierIds: [MODIFIER_IDS.COVER]
  };
  const same = reconcileResolveDefense({
    baseDefense: 19,
    baseIncludesReportedCover: true,
    resolvedCoverBonus: 4,
    measuredCoverBonus: 4,
    reportedDefense
  });
  assert.deepEqual([same.coverDelta, same.defense], [0, 19]);

  const lowered = reconcileResolveDefense({
    baseDefense: 19,
    baseIncludesReportedCover: true,
    resolvedCoverBonus: 2,
    measuredCoverBonus: 4,
    reportedDefense
  });
  assert.deepEqual([lowered.coverDelta, lowered.defense], [-2, 17]);

  // Sharpshooter Size reduction: applied when quick Send Defense omitted it, not double-subtracted when reported,
  // and still applied when resolving from sheet Defense (baseFromReportedDefense = false).
  for (const [opts, expected] of [
    [
      {
        baseDefense: 16,
        baseFromReportedDefense: true,
        reportedDefense: { total: 16, cover: 0, coverBonus: 0, includedModifierIds: [] },
        sharpshooterSizeReduction: 1
      },
      [1, 15]
    ],
    [
      {
        baseDefense: 15,
        baseFromReportedDefense: true,
        reportedDefense: { total: 15, cover: 0, coverBonus: 0, sharpshooterSizeReduction: 1, includedModifierIds: [] },
        sharpshooterSizeReduction: 1
      },
      [0, 15]
    ],
    [
      {
        baseDefense: 20,
        baseFromReportedDefense: false,
        reportedDefense: { total: 18, cover: 0, coverBonus: 0, sharpshooterSizeReduction: 2, includedModifierIds: [] },
        sharpshooterSizeReduction: 2
      },
      [2, 18]
    ]
  ]) {
    const r = reconcileResolveDefense(opts);
    assert.deepEqual([r.sharpshooterDelta, r.defense], expected);
  }
});

// W3.1(d): Shift-Click Quick Damage & Sneak Attack Gates

test("W3.1(d): Sneak Attack auto-includes only when all gates pass, preserving 1 stress damage and base-only boost", () => {
  const scout = makeAgent({ system: { cqbRange: 30, classLevels: { scout: 8 }, activeFeatNames: [] } });
  const pistol = { name: "9mm Pistol", system: { proficiency: "handgun", damage: "1d10+1", qualities: "", range: 20 } };
  const target = makeNpc({ uuid: "Actor.guard", visible: true, testUserPermission: () => true });
  const ok = evaluateQuickSneakAttack({
    attacker: scout,
    weapon: pistol,
    target,
    sourceCheck: hitCheck({ distanceFeet: 25 })
  });
  assert.deepEqual(
    [ok.include, ok.openDialog, ok.dice, ok.stress, ok.cardLabel],
    [true, false, 2, 1, "Sneak +2d6 included"]
  );
  assert.equal(damageBoostEligibility({ checkKind: "damage", damageProfile: { type: "sneak" } }).allowed, false);
});

test("W3.1(d): Sniper extends ranged Sneak Attack only for helpless/vulnerable — never for flanking (p.80, p.341)", () => {
  const sniper = makeAgent({ system: { cqbRange: 30, classLevels: { scout: 4, sniper: 4 } } });
  const rifle = {
    name: "Sniper Rifle",
    system: { proficiency: "rifle", sizeHands: "L/2h", damage: "2d10", qualities: "", range: 50 }
  };
  const target = makeNpc({ uuid: "Actor.guard", visible: true, testUserPermission: () => true });

  const flankedFar = evaluateQuickSneakAttack({
    attacker: sniper,
    weapon: rifle,
    target,
    sourceCheck: hitCheck({ distanceFeet: 80, braced: true })
  });
  assert.deepEqual([flankedFar.include, flankedFar.openDialog], [false, false]);
  assert.match(flankedFar.cardLabel, /p\.341/);

  const vulnerableFar = evaluateQuickSneakAttack({
    attacker: sniper,
    weapon: rifle,
    target,
    sourceCheck: hitCheck({ targetFlanked: false, targetVulnerable: true, distanceFeet: 80, braced: true })
  });
  assert.deepEqual([vulnerableFar.include, vulnerableFar.braced, vulnerableFar.stress], [true, true, 1]);
});

test("W3.1(d): Bludgeon permits lethal-to-subdual Sneak Attack; hidden target immunity shows only GC review", () => {
  const bludgeonScout = makeAgent({ system: { classLevels: { scout: 4 }, activeFeatNames: ["Bludgeon"] } });
  const plainScout = makeAgent({ system: { classLevels: { scout: 4 } } });
  const baton = { name: "Heavy Club", system: { proficiency: "blunt", damage: "1d8", qualities: "" } };
  const target = makeNpc({ uuid: "Actor.guard", visible: true, testUserPermission: () => true });
  const baseCheck = hitCheck({ damageConversion: "subdual" });

  // Without Bludgeon: lethal-to-subdual conversion blocks Sneak Attack; with Bludgeon it is allowed.
  const withoutBludgeon = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target,
    sourceCheck: baseCheck
  });
  assert.equal(withoutBludgeon.include, false);
  assert.match(withoutBludgeon.cardLabel, /Bludgeon/);
  const withBludgeon = evaluateQuickSneakAttack({
    attacker: bludgeonScout,
    weapon: baton,
    target,
    sourceCheck: baseCheck
  });
  assert.equal(withBludgeon.include, true);
  assert.equal(withBludgeon.stress, 1);

  // Unobservable NPC targets (immune OR non-immune) produce the exact same "GC review" (no immunity oracle, §1.3).
  const construct = makeNpc({
    uuid: "Actor.drone",
    system: { npcProfile: { enabled: true, qualities: [{ id: "construct" }] } }
  });
  const hiddenGuard = makeNpc({
    uuid: "Actor.hidden-guard",
    system: { npcProfile: { enabled: true, qualities: [] } }
  });
  const check = hitCheck();
  const immunePlayerView = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target: construct,
    viewerIsGM: false,
    sourceCheck: check
  });
  const nonImmunePlayerView = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target: hiddenGuard,
    viewerIsGM: false,
    sourceCheck: check
  });
  for (const view of [immunePlayerView, nonImmunePlayerView]) {
    assert.equal(view.include, false);
    assert.equal(view.gcReview, true);
    assert.equal(view.cardLabel, "Sneak attack: GC review");
  }
  assert.doesNotMatch(immunePlayerView.cardLabel, /immune|construct/i);

  // On the GC client, hidden immunity resolves privately while keeping "GC review" public.
  const gcView = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target: construct,
    viewerIsGM: true,
    sourceCheck: check
  });
  assert.equal(gcView.include, false);
  assert.equal(gcView.hiddenImmunity, true);
  assert.match(gcView.privateReason, /Construct/);
  assert.equal(gcView.cardLabel, "Sneak attack: GC review");

  // Unknown vitals or multiple qualifying hits open the dialog focused on that question.
  const unknownVitals = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target,
    sourceCheck: hitCheck({ targetVitalsConfirmed: undefined })
  });
  assert.equal(unknownVitals.openDialog, true);
  assert.equal(unknownVitals.focusField, "targetVitalsConfirmed");

  const multiHit = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target,
    sourceCheck: hitCheck({}, 2)
  });
  assert.equal(multiHit.openDialog, true);
  assert.equal(multiHit.focusField, "attackDamageSourceUuid");

  // Derived Uncanny Dodge V exemption prevents flat-footed vulnerability from auto-including Sneak Attack.
  const udTarget = makeNpc({
    uuid: "Actor.ud5",
    visible: true,
    testUserPermission: () => true,
    system: { uncannyDodge: { grade: 5, cannotBeFlatFooted: true } }
  });
  const udRes = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target: udTarget,
    sourceCheck: hitCheck({ targetFlanked: false, targetFlatFooted: true })
  });
  assert.equal(udRes.include, false);
  assert.equal(udRes.openDialog, false);
});

test("reportIncomingDefense increments submissionSeq across 15 -> 17 -> 15 corrections", async () => {
  const prevGame = globalThis.game;
  const prevUi = globalThis.ui;
  const marks = [];
  const message = {
    id: "msg-seq",
    uuid: "ChatMessage.msg-seq",
    flags: { spycraft2: { checkKind: "attack", actorUuid: "Actor.att", attackContext: { revision: 1 } } }
  };
  const gmUser = { id: "gm-1", isGM: true, active: true };
  registerRelay("markCard", {
    describe: () => "markCard",
    run: async ({ value }) => {
      marks.push(value);
      message.flags.spycraft2.incomingDefense = value;
      return true;
    }
  });
  globalThis.game = {
    user: gmUser,
    users: Object.assign([gmUser], { activeGM: gmUser }),
    messages: new Map([[message.id, message]])
  };
  globalThis.ui = { notifications: { info() {}, warn() {} } };
  try {
    const target = makeAgent({ uuid: "Actor.def-seq" });
    for (const [total, evidence] of [
      [15, "e1"],
      [17, "e2"],
      [15, "e3"]
    ]) {
      await reportIncomingDefense(message, target, { total, cover: { grade: 0, defenseBonus: 0 } }, { evidence });
    }
    assert.deepEqual(
      marks.map(m => [m.submissionSeq, m.total]),
      [
        [1, 15],
        [2, 17],
        [3, 15]
      ]
    );
  } finally {
    globalThis.game = prevGame;
    globalThis.ui = prevUi;
  }
});

// #841: Real inline Cover picker on unresolved attack cards

function setupInlineCoverEnv(t, { attacker, target, user, extraActors = [] } = {}) {
  const prev = {
    game: globalThis.game,
    ui: globalThis.ui,
    canvas: globalThis.canvas,
    fromUuidSync: globalThis.fromUuidSync,
    fromUuid: globalThis.fromUuid
  };
  const warnings = [];
  const allActors = [attacker, target, ...extraActors].filter(Boolean);
  const byUuid = new Map(allActors.map(a => [a.uuid, a]));
  const messages = new Map();
  globalThis.fromUuidSync = uuid => byUuid.get(uuid) ?? null;
  globalThis.fromUuid = async uuid => byUuid.get(uuid) ?? null;
  globalThis.canvas = { ready: false, scene: null };
  globalThis.ui = {
    notifications: {
      info() {},
      warn(msg) {
        warnings.push(String(msg));
      },
      error() {}
    }
  };
  globalThis.game = {
    user,
    users: Object.assign([user], { activeGM: user.isGM ? user : null }),
    actors: Object.assign(allActors, { get: id => allActors.find(a => a.id === id) ?? null }),
    messages,
    combats: [],
    combat: null,
    settings: { get: () => false }
  };
  clearInlineCoverPicks();
  t.after(() => {
    clearInlineCoverPicks();
    globalThis.game = prev.game;
    globalThis.ui = prev.ui;
    globalThis.canvas = prev.canvas;
    globalThis.fromUuidSync = prev.fromUuidSync;
    globalThis.fromUuid = prev.fromUuid;
  });
  return { warnings, messages };
}

function makeAttackMessage(attacker, target, checkOverrides = {}) {
  const { attackContext = {}, ...rest } = checkOverrides;
  const msg = {
    id: rest.id ?? "atk-1",
    uuid: rest.uuid ?? "ChatMessage.atk-1",
    isAuthor: true,
    visible: true,
    isContentVisible: true,
    speaker: { actor: attacker.id, alias: attacker.name },
    flags: {
      spycraft2: {
        actorUuid: attacker.uuid,
        weaponUuid: "Item.wpn-1",
        checkKind: "attack",
        rawTotal: 18,
        effectiveTotal: 18,
        operationRevision: 1,
        attackContext: {
          operationId: "op-atk-1",
          targetActorUuid: target?.uuid ?? "",
          ranged: true,
          environment: { regionCover: 0 },
          ...attackContext
        },
        ...rest
      }
    },
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const parts = path.split(".");
        let cursor = msg;
        for (let i = 0; i < parts.length - 1; i++) {
          const part = parts[i];
          if (part.startsWith("-=")) continue;
          if (!cursor[part] || typeof cursor[part] !== "object") cursor[part] = {};
          cursor = cursor[part];
        }
        const leaf = parts[parts.length - 1];
        if (leaf.startsWith("-=")) delete cursor[leaf.slice(2)];
        else cursor[leaf] = value;
      }
      return msg;
    }
  };
  return msg;
}

function getResolveControl(message, attacker, user) {
  const controls = rollPipeline.chatControls({
    message,
    check: message.flags.spycraft2,
    actor: attacker,
    user,
    checkKind: "attack"
  });
  return controls.find(c => c.id === "attackResolutionControl" && c.key !== "resolveDialog") ?? null;
}

test("#841: GC gets inline Cover preset to measured cover; override changes result (cover-only miss & Total cover); player view leaks nothing", async t => {
  const gcUser = { id: "gc-1", isGM: true, active: true };
  const playerUser = { id: "p-1", isGM: false, active: true };
  const attacker = makeAgent({
    uuid: "Actor.att-841",
    id: "att-841",
    isOwner: true,
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const target = makeNpc({
    uuid: "Actor.tgt-841",
    id: "tgt-841",
    isOwner: true,
    system: { defense: { total: 15, dexterity: 1, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false } }
  });
  const { messages } = setupInlineCoverEnv(t, { attacker, target, user: gcUser });

  // Measured regionCover = 1 (Quarter, +2 -> Defense 17). Attack total 18 hits Defense 17.
  const msg = makeAttackMessage(attacker, target, {
    rawTotal: 18,
    effectiveTotal: 18,
    attackContext: { environment: { regionCover: 1 } }
  });
  messages.set(msg.id, msg);

  // Player view: NO inlineCover picker, NO measured cover written into flags or control.
  globalThis.game.user = playerUser;
  const playerCtrl = getResolveControl(msg, attacker, playerUser);
  assert.equal(playerCtrl.inlineCover, undefined);
  assert.equal(msg.flags.spycraft2.inlineCover, undefined);
  assert.equal(msg.flags.spycraft2.measuredCover, undefined);

  // GC view: inlineCover preset to "1", aria-label "Cover".
  globalThis.game.user = gcUser;
  const gcCtrl = getResolveControl(msg, attacker, gcUser);
  assert.equal(gcCtrl.inlineCover.ariaLabel, "Cover");
  assert.equal(gcCtrl.inlineCover.value, "1");
  assert.match(gcCtrl.label, /Resolve vs Defense 15 \+2 cover: hit/);

  // Override to 2 (Half, +4 -> Defense 19): total 18 misses ONLY because of cover -> hitsCover = true!
  const updated = gcCtrl.inlineCover.onChange("2");
  assert.match(updated.label, /Resolve vs Defense 15 \+4 cover: hits the cover/);
  assert.equal(updated.emphasis, "primary");
  // Message flags stay untouched by picking.
  assert.equal(msg.flags.spycraft2.inlineCover, undefined);

  // Override to 4 (Total cover): label shows total cover.
  const totalState = gcCtrl.inlineCover.onChange("4");
  assert.match(totalState.label, /Resolve vs Defense 15 \+ total cover/);

  // Override back to 0 (None) and resolve -> hits directly at Defense 15 with no cover!
  const noneState = gcCtrl.inlineCover.onChange("0");
  assert.match(noneState.label, /Resolve vs Defense 15: hit/);
  await gcCtrl.run();
  assert.equal(msg.flags.spycraft2.attackResolution.defense, 15);
  assert.equal(msg.flags.spycraft2.attackResolution.hit, true);
  assert.equal(msg.flags.spycraft2.attackResolution.cover, null);
});

test("#841: unknown measured cover blocks one-click Resolve and Alt+Enter until a grade is picked", async t => {
  const gcUser = { id: "gc-1", isGM: true, active: true };
  const attacker = makeAgent({
    uuid: "Actor.att-unk",
    id: "att-unk",
    isOwner: true,
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const target = makeNpc({
    uuid: "Actor.tgt-unk",
    id: "tgt-unk",
    isOwner: true,
    system: { defense: { total: 14, dexterity: 1, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false } }
  });
  const { messages } = setupInlineCoverEnv(t, { attacker, target, user: gcUser });

  const msg = makeAttackMessage(attacker, target, {
    id: "atk-unk",
    uuid: "ChatMessage.atk-unk",
    rawTotal: 20,
    effectiveTotal: 20,
    attackContext: { geometry: { cover: { status: "unknown" } }, environment: { regionCover: 0 } }
  });
  messages.set(msg.id, msg);

  const ctrl = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrl.inlineCover.value, "");
  assert.ok(ctrl.disabled);

  // Alt+Enter (nextCardStep) is blocked while cover is unknown.
  const blockedStep = nextCardStep(msg, { user: gcUser });
  assert.notEqual(blockedStep?.permission, "allowed");

  // GC picks Half cover (2) -> unlocks Resolve and Alt+Enter uses the pick!
  const unlocked = ctrl.inlineCover.onChange("2");
  assert.equal(unlocked.disabled, undefined);
  assert.equal(unlocked.emphasis, "primary");
  assert.match(unlocked.label, /Resolve vs Defense 14 \+4 cover: hit/);

  const step = nextCardStep(msg, { user: gcUser });
  assert.equal(step.permission, "allowed");
  assert.match(step.label, /Resolve vs Defense 14 \+4 cover: hit/);
  await step.run();
  assert.equal(msg.flags.spycraft2.attackResolution.defense, 18);
  assert.equal(msg.flags.spycraft2.attackResolution.cover.grade, 2);
  assert.equal(msg.flags.spycraft2.attackResolution.hit, true);
});

test("#841: inline Cover reconciles against reported Defense without double counting", async t => {
  const gcUser = { id: "gc-1", isGM: true, active: true };
  const attacker = makeAgent({
    uuid: "Actor.att-rep",
    id: "att-rep",
    isOwner: true,
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const target = makeAgent({
    uuid: "Actor.tgt-rep",
    id: "tgt-rep",
    isOwner: true,
    system: { defense: { total: 15, dexterity: 2, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false } }
  });
  const { messages } = setupInlineCoverEnv(t, { attacker, target, user: gcUser });

  // Target reported Defense 19 (base 15 + Half cover +4).
  const msg1 = makeAttackMessage(attacker, target, {
    id: "atk-rep-1",
    uuid: "ChatMessage.atk-rep-1",
    rawTotal: 20,
    effectiveTotal: 20,
    incomingDefense: {
      targetUuid: target.uuid,
      total: 19,
      cover: 2,
      coverBonus: 4,
      personalCover: 0,
      sceneryCover: 2,
      includedModifierIds: [MODIFIER_IDS.COVER]
    }
  });
  messages.set(msg1.id, msg1);
  const ctrl1 = getResolveControl(msg1, attacker, gcUser);
  assert.equal(ctrl1.inlineCover.value, "2");
  assert.match(ctrl1.label, /Resolve vs checked Defense 19: hit/);
  await ctrl1.run();
  assert.equal(msg1.flags.spycraft2.attackResolution.defense, 19);

  // Same reported Defense 19, GC lowers inline Cover from 2 -> 1 (+2) -> Defense 17 (never 21!).
  const msg2 = makeAttackMessage(attacker, target, {
    id: "atk-rep-2",
    uuid: "ChatMessage.atk-rep-2",
    rawTotal: 18,
    effectiveTotal: 18,
    incomingDefense: {
      targetUuid: target.uuid,
      total: 19,
      cover: 2,
      coverBonus: 4,
      personalCover: 0,
      sceneryCover: 2,
      includedModifierIds: [MODIFIER_IDS.COVER]
    }
  });
  messages.set(msg2.id, msg2);
  const ctrl2 = getResolveControl(msg2, attacker, gcUser);
  const lowered = ctrl2.inlineCover.onChange("1");
  assert.match(lowered.label, /Resolve vs checked Defense 17: hit/);
  await ctrl2.run();
  assert.equal(msg2.flags.spycraft2.attackResolution.defense, 17);
  assert.equal(msg2.flags.spycraft2.attackResolution.cover.grade, 1);
});

test("#841: picked grade is cover before attacker reductions; Resolve label matches final Defense after reductions", async t => {
  const gcUser = { id: "gc-1", isGM: true, active: true };
  // Counter-Terrorist level 7 has Precision Takedown II (-2 partial cover grades, never Total).
  const attacker = makeAgent({
    uuid: "Actor.att-ct7",
    id: "att-ct7",
    isOwner: true,
    system: { classLevels: { counterterrorist: 7 } },
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const target = makeNpc({
    uuid: "Actor.tgt-ct7",
    id: "tgt-ct7",
    isOwner: true,
    system: { defense: { total: 14, dexterity: 1, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false } }
  });
  const { messages } = setupInlineCoverEnv(t, { attacker, target, user: gcUser });

  const msg = makeAttackMessage(attacker, target, {
    id: "atk-ct7",
    uuid: "ChatMessage.atk-ct7",
    rawTotal: 17,
    effectiveTotal: 17
  });
  messages.set(msg.id, msg);

  const ctrl = getResolveControl(msg, attacker, gcUser);
  // Picking Three-quarters (3) before reductions -> Precision Takedown II reduces 3 -> 1 (+2) -> Defense 16!
  const reduced = ctrl.inlineCover.onChange("3");
  assert.match(reduced.label, /Resolve vs Defense 14 \+2 cover: hit/);
  await ctrl.run();
  assert.equal(msg.flags.spycraft2.attackResolution.defense, 16);
  assert.equal(msg.flags.spycraft2.attackResolution.cover.grade, 1);
  assert.equal(msg.flags.spycraft2.attackResolution.hit, true);

  // Plain-scenery reported Defense with Precision Takedown II: raw sceneryCover = 3 reduced to cover = 1 (+2).
  // Picker MUST preset to the pre-reduction scenery grade "3" so moving down to "2" lowers Defense to 14 (+0),
  // rather than presetting to post-reduction "1" and inverting the dropdown.
  const msgRep = makeAttackMessage(attacker, target, {
    id: "atk-ct7-rep",
    uuid: "ChatMessage.atk-ct7-rep",
    rawTotal: 17,
    effectiveTotal: 17,
    incomingDefense: {
      targetUuid: target.uuid,
      total: 16,
      cover: 1,
      coverBonus: 2,
      personalCover: 0,
      sceneryCover: 3,
      includedModifierIds: [MODIFIER_IDS.COVER]
    }
  });
  messages.set(msgRep.id, msgRep);
  const ctrlRep = getResolveControl(msgRep, attacker, gcUser);
  assert.equal(ctrlRep.inlineCover.value, "3");
  assert.match(ctrlRep.label, /Resolve vs checked Defense 16: hit/);
  const stepDown = ctrlRep.inlineCover.onChange("2");
  assert.match(stepDown.label, /Resolve vs checked Defense 14: hit/);
  await ctrlRep.run();
  assert.equal(msgRep.flags.spycraft2.attackResolution.defense, 14);
  assert.equal(msgRep.flags.spycraft2.attackResolution.cover, null);
});

test("#841: explicit GC pick survives redraws (boosts) and drops on target or attack change", t => {
  const gcUser = { id: "gc-1", isGM: true, active: true };
  const attacker = makeAgent({ uuid: "Actor.att-rd", id: "att-rd", isOwner: true });
  const target1 = makeNpc({ uuid: "Actor.tgt-rd1", id: "tgt-rd1", isOwner: true });
  const target2 = makeNpc({ uuid: "Actor.tgt-rd2", id: "tgt-rd2", isOwner: true });
  setupInlineCoverEnv(t, { attacker, target: target1, extraActors: [target2], user: gcUser });

  const msg = makeAttackMessage(attacker, target1, {
    id: "atk-rd",
    uuid: "ChatMessage.atk-rd",
    rawTotal: 15,
    effectiveTotal: 15,
    attackContext: { environment: { regionCover: 1 } }
  });
  const ctrl1 = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrl1.inlineCover.value, "1");
  ctrl1.inlineCover.onChange("3");
  assert.equal(getInlineCoverPick(msg, msg.flags.spycraft2, target1.uuid), 3);

  // Boost changes effectiveTotal and card redraws -> pick stays "3" (never falls back to measured "1").
  msg.flags.spycraft2.effectiveTotal = 21;
  const ctrlAfterBoost = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrlAfterBoost.inlineCover.value, "3");
  assert.match(ctrlAfterBoost.label, /Resolve vs Defense 14 \+6 cover: hit/);

  // Target changes -> pick is dropped and preset returns to measured "1".
  msg.flags.spycraft2.attackContext.targetActorUuid = target2.uuid;
  const ctrlNewTarget = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrlNewTarget.inlineCover.value, "1");

  // Re-pick "2", then declared attack changes (rawTotal changes) -> pick is dropped.
  ctrlNewTarget.inlineCover.onChange("2");
  assert.equal(getInlineCoverPick(msg, msg.flags.spycraft2, target2.uuid), 2);
  msg.flags.spycraft2.rawTotal = 19;
  const ctrlNewAttack = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrlNewAttack.inlineCover.value, "1");
});

test("#841: untouched picker detects cover drift on click and refuses instead of resolving with a different number", async t => {
  const gcUser = { id: "gc-1", isGM: true, active: true };
  const attacker = makeAgent({
    uuid: "Actor.att-drift",
    id: "att-drift",
    isOwner: true,
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const target = makeNpc({ uuid: "Actor.tgt-drift", id: "tgt-drift", isOwner: true });
  const { warnings, messages } = setupInlineCoverEnv(t, { attacker, target, user: gcUser });

  const msg = makeAttackMessage(attacker, target, {
    id: "atk-drift",
    uuid: "ChatMessage.atk-drift",
    rawTotal: 19,
    effectiveTotal: 19,
    attackContext: { environment: { regionCover: 1 } }
  });
  messages.set(msg.id, msg);

  const ctrl = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrl.inlineCover.value, "1");

  // Cover drifts on the map/region before the GC presses Resolve (without touching the picker).
  msg.flags.spycraft2.attackContext.environment.regionCover = 3;
  await ctrl.run();
  assert.equal(msg.flags.spycraft2.attackResolution, undefined);
  assert.ok(warnings.some(w => /Cover changed since this card was drawn/i.test(w)));
});

test("#841: two GCs with different picks: only the first Resolve counts and the second is refused", async t => {
  const gc1 = { id: "gc-1", isGM: true, active: true };
  const gc2 = { id: "gc-2", isGM: true, active: true };
  const attacker = makeAgent({
    uuid: "Actor.att-2gc",
    id: "att-2gc",
    isOwner: true,
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const target = makeNpc({
    uuid: "Actor.tgt-2gc",
    id: "tgt-2gc",
    isOwner: true,
    system: { defense: { total: 14, dexterity: 1, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false } }
  });
  const { warnings, messages } = setupInlineCoverEnv(t, { attacker, target, user: gc1 });

  const msg = makeAttackMessage(attacker, target, {
    id: "atk-2gc",
    uuid: "ChatMessage.atk-2gc",
    rawTotal: 22,
    effectiveTotal: 22
  });
  messages.set(msg.id, msg);

  const ctrl1 = getResolveControl(msg, attacker, gc1);
  const ctrl2 = getResolveControl(msg, attacker, gc2);

  // GC1 picks Quarter (1 -> Defense 16) and resolves first.
  setInlineCoverPick(msg, 1, { check: msg.flags.spycraft2, targetUuid: target.uuid });
  await ctrl1.run();
  assert.equal(msg.flags.spycraft2.attackResolution.defense, 16);

  // GC2 (who had Three-quarters on screen) presses Resolve afterwards -> refused, GC1's result stands!
  globalThis.game.user = gc2;
  setInlineCoverPick(msg, 3, { check: msg.flags.spycraft2, targetUuid: target.uuid });
  await ctrl2.run();
  assert.equal(msg.flags.spycraft2.attackResolution.defense, 16);
  assert.ok(warnings.some(w => /already been resolved/i.test(w)));
});

test("#841: Human Shield (with Safe Attack), Home Turf and partial submersion survive picking a different scenery grade", async t => {
  const gcUser = { id: "gc-1", isGM: true, active: true };
  // Counter-Terrorist level 4: Precision Takedown I (-1 partial grade) + Safe Attack (halves human shield Defense).
  const attacker = makeAgent({
    uuid: "Actor.att-hs",
    id: "att-hs",
    isOwner: true,
    system: { classLevels: { counterterrorist: 4 } },
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const target = makeAgent({
    uuid: "Actor.tgt-hs",
    id: "tgt-hs",
    isOwner: true,
    system: {
      defense: { total: 14, dexterity: 2, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false },
      activeFeatNames: ["Home Turf", "Aquatic Training"]
    }
  });
  const { messages } = setupInlineCoverEnv(t, { attacker, target, user: gcUser });

  // Target reports Defense with personalCover 1 (Human Shield +2), sceneryCover 2, Home Turf (scenery +1 -> 3),
  // partial submersion (capped at 4 combined -> personal 1 + scenery 3 = 4).
  const defPlan = incomingDefensePlan(target.system, {
    cover: {
      personalCover: 1,
      sceneryCover: 2,
      humanShieldDefense: 2,
      homeTurfCover: true,
      homeTurfCoverSource: "scenery",
      partialSubmersionCover: true
    }
  });
  const msg = makeAttackMessage(attacker, target, {
    id: "atk-hs",
    uuid: "ChatMessage.atk-hs",
    rawTotal: 25,
    effectiveTotal: 25
  });
  messages.set(msg.id, msg);
  registerRelay("markCard", {
    describe: () => "markCard",
    run: async ({ value }) => {
      msg.flags.spycraft2.incomingDefense = value;
      return true;
    }
  });
  await reportIncomingDefense(msg, target, defPlan);

  assert.equal(msg.flags.spycraft2.incomingDefense.humanShieldDefense, 2);
  assert.equal(msg.flags.spycraft2.incomingDefense.homeTurfCover, true);
  assert.equal(msg.flags.spycraft2.incomingDefense.partialSubmersionCover, true);

  // GC lowers scenery cover from 2 -> 1:
  // Home Turf (+1 -> scenery 2) + partial submersion (+1 -> scenery 3) + personalCover 1 => baseGrade 4 (Total cover)!
  // Change to scenery 1 with Home Turf only (personal 1 + scenery 1 + Home Turf -> scenery 2 => baseGrade 3):
  // Let's verify both: first scenery 1 keeps Home Turf + submersion (scenery 1 -> 3, combined 4 -> total cover),
  // and scenery 0 drops terrain boosts cleanly while keeping Human Shield (personal 1 -> PT I reduces 1 -> 0).
  const ctrl = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrl.inlineCover.value, "2");
  const withScenery1 = ctrl.inlineCover.onChange("1");
  assert.match(withScenery1.label, /total cover/);

  // Test partial combined result where Safe Attack + Home Turf + Human Shield all appear in final Defense:
  // personalCover 1 (Human Shield +2), sceneryCover 1, Home Turf (scenery +1 -> scenery 2), combined baseGrade 3 ->
  // CT4 Precision Takedown I reduces 3 -> 2 (listedDefenseBonus 4); Safe Attack halves humanShieldDefense 2 -> 1 => defenseBonus 3!
  const msg2 = makeAttackMessage(attacker, target, {
    id: "atk-hs-2",
    uuid: "ChatMessage.atk-hs-2",
    rawTotal: 25,
    effectiveTotal: 25
  });
  messages.set(msg2.id, msg2);
  const defPlan2 = incomingDefensePlan(target.system, {
    cover: {
      personalCover: 1,
      sceneryCover: 2,
      humanShieldDefense: 2,
      homeTurfCover: true,
      homeTurfCoverSource: "scenery"
    }
  });
  registerRelay("markCard", {
    describe: () => "markCard",
    run: async ({ value }) => {
      msg2.flags.spycraft2.incomingDefense = value;
      return true;
    }
  });
  await reportIncomingDefense(msg2, target, defPlan2);
  const ctrl2 = getResolveControl(msg2, attacker, gcUser);
  assert.equal(ctrl2.inlineCover.value, "2");
  const lowered = ctrl2.inlineCover.onChange("1");
  assert.match(lowered.label, /Resolve vs checked Defense 17: hit/);
  await ctrl2.run();
  assert.equal(msg2.flags.spycraft2.attackResolution.defense, 17);
  assert.equal(msg2.flags.spycraft2.attackResolution.cover.grade, 2);
  assert.equal(msg2.flags.spycraft2.attackResolution.cover.bonus, 3);
  assert.equal(msg2.flags.spycraft2.attackResolution.cover.personalCover, 1);
  assert.equal(msg2.flags.spycraft2.attackResolution.cover.sceneryCover, 2);
});

test("#841: undeclared target shows Cover? with no target, redraws on GC targeting for one-press resolve, drops stale pick on target switch, and detects drift", async t => {
  const gcUser = { id: "gc-1", isGM: true, active: true, targets: new Set() };
  const playerUser = { id: "p-1", isGM: false, active: true, targets: new Set() };
  const attacker = makeAgent({
    uuid: "Actor.att-unt",
    id: "att-unt",
    isOwner: true,
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const targetA = makeNpc({
    uuid: "Actor.tgt-unt-a",
    id: "tgt-unt-a",
    name: "Guard A",
    isOwner: true,
    system: { defense: { total: 14, dexterity: 1, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false } }
  });
  const targetB = makeNpc({
    uuid: "Actor.tgt-unt-b",
    id: "tgt-unt-b",
    name: "Guard B",
    isOwner: true,
    system: { defense: { total: 16, dexterity: 1, dodgeBonuses: 0, dodgeLost: 0, vulnerable: false } }
  });
  const { warnings, messages } = setupInlineCoverEnv(t, {
    attacker,
    target: targetA,
    extraActors: [targetB],
    user: gcUser
  });
  const redrawn = [];
  globalThis.ui.chat = {
    element: {
      querySelector: () => ({}),
      querySelectorAll: () => [...messages.keys()].map(messageId => ({ dataset: { messageId } }))
    },
    updateMessage(m) {
      redrawn.push(m.id);
    }
  };

  // Undeclared-target unresolved attack + a declared-target attack (must NOT be redrawn by targetToken).
  const msg = makeAttackMessage(attacker, null, {
    id: "atk-unt",
    uuid: "ChatMessage.atk-unt",
    rawTotal: 20,
    effectiveTotal: 20,
    attackContext: { targetActorUuid: "", environment: { regionCover: 0 } }
  });
  msg.logged = true;
  const declaredMsg = makeAttackMessage(attacker, targetA, {
    id: "atk-decl",
    uuid: "ChatMessage.atk-decl"
  });
  declaredMsg.logged = true;
  messages.set(msg.id, msg);
  messages.set(declaredMsg.id, declaredMsg);

  // 1) No target at all -> picker shows unmeasured option ("", Cover?) instead of "No cover".
  const ctrlNoTarget = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrlNoTarget.inlineCover.value, "");
  assert.equal(ctrlNoTarget.inlineCover.options[0].value, "");

  // 2) GC targets targetA -> scheduleUntargetedAttackRedraw redraws only undeclared unresolved cards for GC.
  gcUser.targets = new Set([{ actor: targetA }]);
  assert.equal(scheduleUntargetedAttackRedraw(playerUser, { delayMs: 0 }), false);
  assert.equal(scheduleUntargetedAttackRedraw(gcUser, { delayMs: 0 }), true);
  assert.deepEqual(redrawn, ["atk-unt"]);

  // After redraw, picker presets to targetA's measured cover ("0"), and Resolve settles in one press!
  const ctrlA = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrlA.inlineCover.value, "0");

  // 3) Stale pick: GC picks 3 for targetA, then targets targetB before pressing Resolve -> pick dropped & refused!
  ctrlA.inlineCover.onChange("3");
  assert.equal(getInlineCoverPick(msg, msg.flags.spycraft2, targetA.uuid), 3);
  gcUser.targets = new Set([{ actor: targetB }]);
  await ctrlA.run();
  assert.equal(msg.flags.spycraft2.attackResolution, undefined);
  assert.equal(getInlineCoverPick(msg, msg.flags.spycraft2, targetA.uuid), null);
  assert.ok(warnings.some(w => /Target selection changed/i.test(w)));

  // 4) Cover drift on same targeted token (no pick): measured cover changes between render and click -> refused!
  warnings.length = 0;
  const ctrlB = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrlB.inlineCover.value, "0");
  msg.flags.spycraft2.attackContext.environment.regionCover = 2;
  await ctrlB.run();
  assert.equal(msg.flags.spycraft2.attackResolution, undefined);
  assert.ok(warnings.some(w => /Cover changed since this card was drawn/i.test(w)));

  // 5) Re-rendered after drift with measured cover 2 -> one-press Resolve succeeds at Defense 16 + 4 = 20!
  const ctrlB2 = getResolveControl(msg, attacker, gcUser);
  assert.equal(ctrlB2.inlineCover.value, "2");
  await ctrlB2.run();
  assert.equal(msg.flags.spycraft2.attackResolution.targetUuid, targetB.uuid);
  assert.equal(msg.flags.spycraft2.attackResolution.defense, 20);
  assert.equal(msg.flags.spycraft2.attackResolution.cover.grade, 2);
});

function undeclaredAttack(t) {
  const user = { id: "gc", isGM: true, active: true };
  const attacker = makeAgent({
    uuid: "Actor.source",
    id: "source",
    isOwner: true,
    async confirmCheckOutcome(msg, { succeeded }) {
      msg.flags.spycraft2.successConfirmed = succeeded;
      return true;
    }
  });
  const target = makeNpc({ uuid: "Actor.first", id: "first", isOwner: true, system: { defense: { total: 14 } } });
  const other = makeNpc({ uuid: "Actor.other", id: "other", isOwner: true, system: { defense: { total: 16 } } });
  user.targets = new Set([{ actor: target }]);
  const { messages } = setupInlineCoverEnv(t, { attacker, target, user, extraActors: [other] });
  const msg = makeAttackMessage(attacker, null);
  messages.set(msg.id, msg);
  return { user, target, other, msg, messages, control: () => getResolveControl(msg, attacker, user) };
}

test("#849: Resolve attacks the actor measured at click even if targeting changes during settlement", async t => {
  const { user, target, other, msg, control } = undeclaredAttack(t);
  const resolve = control();
  let reads = 0;
  Object.defineProperty(user, "targets", { get: () => new Set([{ actor: reads++ ? other : target }]) });
  await resolve.run();
  assert.equal(msg.flags.spycraft2.attackResolution?.targetUuid, target.uuid);
});

test("#849: unknown cover gates only a targeted Resolve and follows grade changes", t => {
  const { user, msg, control } = undeclaredAttack(t);
  msg.flags.spycraft2.attackContext.geometry = { cover: { status: "unknown" } };
  const resolve = control();
  assert.equal(resolve.inlineCover.value, "");
  assert.match(resolve.disabled, /cover/i);
  assert.ok(!resolve.inlineCover.onChange("0").disabled);
  assert.ok(resolve.inlineCover.onChange("").disabled);
  user.targets.clear();
  assert.ok(!control().disabled);
});

test("#849: targeting redraw looks up drawn IDs without iterating history", t => {
  const { user, msg, messages } = undeclaredAttack(t);
  msg.logged = true;
  messages.values = () => assert.fail("scanned history");
  const drawn = [];
  const element = { querySelector: () => ({}), querySelectorAll: () => [{ dataset: { messageId: msg.id } }] };
  globalThis.ui.chat = { element, updateMessage: m => drawn.push(m.id) };
  scheduleUntargetedAttackRedraw(user, { delayMs: 0 });
  assert.deepEqual(drawn, [msg.id]);
});
