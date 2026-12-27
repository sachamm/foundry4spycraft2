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
  evaluateQuickSneakAttack,
  pickCombinedCoverStruck,
  reconcileResolveDefense,
  resolveCoverPlan
} from "../module/apps/damage-application.mjs";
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
      activeFeatNames: ["Dueling Basics", "Whirling Stance"],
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
  for (const id of ["dueling", "whirling", "foibles", "laserDamage", "securityDevice", "terrainCover"]) {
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
