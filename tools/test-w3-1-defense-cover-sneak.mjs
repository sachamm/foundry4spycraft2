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
  return {
    id: rest.id ?? "npc-1",
    uuid: rest.uuid ?? "Actor.npc-1",
    name: rest.name ?? "Syndicate Sniper",
    type: "npc",
    isOwner: rest.isOwner ?? false,
    visible: rest.visible ?? false,
    hasPlayerOwner: false,
    flags: rest.flags ?? {},
    items: rest.items ?? [],
    testUserPermission: rest.testUserPermission ?? (() => false),
    system: {
      careerLevel: 6,
      cqbRange: 30,
      defense: { total: 14, dexterity: 1, dodgeBonuses: 1, dodgeLost: 0, vulnerable: false },
      activeFeatNames: [],
      conditionContext: {},
      classes: [],
      ...system
    },
    ...rest
  };
}

/* -------------------------------------------------------------------------- */
/*  W3.1(a): nextCardStep() State Machine & Turn Safeguards                   */
/* -------------------------------------------------------------------------- */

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
  assert.equal(isLegalCardTransition("pending-defense", "resolve"), true);
  assert.equal(isLegalCardTransition("resolve", "damage"), true);
  assert.equal(isLegalCardTransition("damage", "apply"), true);
  assert.equal(isLegalCardTransition("apply", "required-saves"), true);
  assert.equal(isLegalCardTransition("finish", "undo"), true);

  // Backward transitions without explicit reopen/undo are rejected.
  assert.equal(isLegalCardTransition("damage", "pending-defense"), false);
  assert.equal(isLegalCardTransition("apply", "resolve"), false);
  assert.equal(isLegalCardTransition("undo", "finish"), false);
});

test("W3.1(a): Boost Defense timing is restricted strictly to round start (p.62)", () => {
  assert.equal(validateBoostDefenseTiming({ roundStart: true }).allowed, true);
  assert.equal(validateBoostDefenseTiming({ phase: "round-start" }).allowed, true);
  assert.equal(validateBoostDefenseTiming({ roundStart: false }).allowed, false);
  assert.equal(validateBoostDefenseTiming({ combat: { started: true, turn: 2 } }).allowed, false);
  assert.equal(validateBoostDefenseTiming({ combat: { started: true, turn: 0 } }).allowed, true);
});

test("W3.1(a): validateTurnTransition enforces combat stamp, revision, surrender, Give back, Previous turn, Delay/Ready", () => {
  const combat = {
    id: "combat-1",
    started: true,
    round: 2,
    turn: 1,
    flags: { spycraft2: { turnRevision: 4 } }
  };
  assert.equal(
    validateTurnTransition(combat, { combatStamp: { id: "combat-1", round: 1, turn: 1 } }).code,
    "stale-combat"
  );
  assert.equal(validateTurnTransition(combat, { expectedRevision: 3 }).code, "stale-revision");
  assert.equal(
    validateTurnTransition(combat, { action: "endTurn", unusedHalfActions: 1, surrenderConfirmed: false }).code,
    "confirm-surrender"
  );
  assert.equal(
    validateTurnTransition(combat, { action: "endTurn", unusedHalfActions: 1, surrenderConfirmed: true }).allowed,
    true
  );
  assert.equal(validateTurnTransition(combat, { action: "previousTurn", user: { isGM: false } }).code, "gc-only");
  assert.equal(validateTurnTransition(combat, { action: "previousTurn", user: { isGM: true } }).allowed, true);
  assert.equal(validateTurnTransition(combat, { action: "giveBack", hasPriorTransfer: false }).code, "no-prior-turn");
  assert.equal(validateTurnTransition(combat, { action: "giveBack", hasPriorTransfer: true }).allowed, true);
  assert.equal(validateTurnTransition(combat, { action: "delay", unableToAct: true }).code, "unable-to-act");
  assert.equal(
    validateTurnTransition(combat, { action: "nextTurn", pendingOwnerDecision: true, handoff: false }).code,
    "waiting-owner"
  );
  assert.equal(
    validateTurnTransition(combat, { action: "nextTurn", pendingOwnerDecision: true, gcException: true }).allowed,
    true
  );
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
  assert.equal(gcStep.permission, "waiting-owner");
  assert.equal(gcStep.operation, "pending-defense");
  assert.equal(gcStep.targetTokenUuid, "Scene.s1.Token.t2");
  assert.equal(gcStep.expectedRevision, 2);

  // Stale expectedRevision is blocked.
  const staleStep = nextCardStep(msg, { user: playerUser, expectedRevision: 1 });
  assert.equal(staleStep.permission, "blocked");
  assert.equal(staleStep.operation, "stale");

  // Player viewer gets allowed pending-defense step (player does not own the NPC attacker).
  globalThis.game.user = playerUser;
  attacker.isOwner = false;
  msg.isAuthor = false;
  const playerStep = nextCardStep(msg, { user: playerUser });
  assert.equal(playerStep.permission, "allowed");
  assert.equal(playerStep.operation, "pending-defense");
  assert.match(playerStep.label, /Send Defense 15/);
});

/* -------------------------------------------------------------------------- */
/*  W3.1(b): 1-Click Send Defense N & Hidden Attacker-Feat Privacy            */
/* -------------------------------------------------------------------------- */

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
  assert.ok(ids.includes("dueling"));
  assert.ok(ids.includes("whirling"));
  assert.ok(ids.includes("foibles"));
  assert.ok(ids.includes("laserDamage"));
  assert.ok(ids.includes("securityDevice"));
  assert.ok(ids.includes("terrainCover"));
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

  // Attack-time flat-footed status & laser dodge removal.
  const laserPlan = quickDefensePlan(
    plainDefender,
    { sceneryCover: 0, coverStatus: "known", damageType: "laser", flatFootedAtAttack: true },
    { actors: [plainDefender], user: playerUser }
  );
  // Base 15 - 2 dex - 2 dodge = 11 (flat-footed removes positive Dex & dodge; laser also ignores dodge).
  assert.equal(laserPlan.plan.total, 11);
  assert.equal(laserPlan.plan.flatFooted, true);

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
  assert.equal(controls[0].id, "targetSendDefense");
  assert.equal(controls[0].emphasis, "primary");
  assert.match(controls[0].label, /Send Defense 15 \(Guard 1\)/);
  assert.doesNotMatch(controls[0].label, /0 half actions/i);
  assert.equal(controls[1].id, "targetCheckDefense");
  assert.equal(controls[1].label, "Adjust…");
});

/* -------------------------------------------------------------------------- */
/*  W3.1(c): Inline Cover on Resolve & Net-Delta Reconciliation               */
/* -------------------------------------------------------------------------- */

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

  const allowedKnownTotal = resolveCoverPlan({ personalCover: 4, coverStatus: "unknown" });
  assert.equal(allowedKnownTotal.blocked, false);
  assert.equal(allowedKnownTotal.plan.grade, 4);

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
  const handgun = { system: { proficiency: "handgun", range: 20 } };
  const sharpNoDist = resolveCoverPlan({
    personalCover: 0,
    sceneryWallCover: 2,
    ranged: true,
    attacker: sharpAndCqb,
    attackerWeapon: handgun,
    distanceFeet: undefined,
    opponentConfirmed: true
  });
  assert.equal(sharpNoDist.plan.sharpshooterReduction, 1);
  assert.equal(sharpNoDist.plan.grade, 1);

  // Combined cover random picker returns personal, scenery, or both.
  assert.equal(
    pickCombinedCoverStruck(() => 0.1),
    "personal"
  );
  assert.equal(
    pickCombinedCoverStruck(() => 0.5),
    "scenery"
  );
  assert.equal(
    pickCombinedCoverStruck(() => 0.9),
    "both"
  );
});

test("W3.1(c): reconcileResolveDefense applies net delta only so reported Defense cover is never double-added", () => {
  const reportedDefense = {
    targetUuid: "Actor.target",
    total: 19, // base 15 + 4 cover
    cover: 2,
    coverBonus: 4,
    includedModifierIds: [MODIFIER_IDS.COVER]
  };
  // Same cover (+4): net delta is 0 -> Defense remains 19, NOT 23.
  const same = reconcileResolveDefense({
    baseDefense: 19,
    baseIncludesReportedCover: true,
    resolvedCoverBonus: 4,
    measuredCoverBonus: 4,
    reportedDefense
  });
  assert.equal(same.coverDelta, 0);
  assert.equal(same.defense, 19);

  // Reduced cover (+2 via Precision Takedown): net delta is -2 -> Defense becomes 17.
  const lowered = reconcileResolveDefense({
    baseDefense: 19,
    baseIncludesReportedCover: true,
    resolvedCoverBonus: 2,
    measuredCoverBonus: 4,
    reportedDefense
  });
  assert.equal(lowered.coverDelta, -2);
  assert.equal(lowered.defense, 17);
});

/* -------------------------------------------------------------------------- */
/*  W3.1(d): Shift-Click Quick Damage & Sneak Attack Gates                    */
/* -------------------------------------------------------------------------- */

test("W3.1(d): Sneak Attack auto-includes only when all gates pass, preserving 1 stress damage and base-only boost", () => {
  const scout = makeAgent({
    system: {
      cqbRange: 30,
      classLevels: { scout: 8 }, // 2d6 sneak attack
      activeFeatNames: []
    }
  });
  const pistol = {
    name: "9mm Pistol",
    system: { proficiency: "handgun", damage: "1d10+1", qualities: "", range: 20 }
  };
  const target = makeNpc({ uuid: "Actor.guard", visible: true, testUserPermission: () => true });
  const sourceCheck = {
    successConfirmed: true,
    attackResolution: { hit: true, hits: 1, targetUuid: target.uuid },
    attackContext: {
      targetFlanked: true,
      targetVitalsConfirmed: true,
      distanceFeet: 25
    }
  };

  const ok = evaluateQuickSneakAttack({ attacker: scout, weapon: pistol, target, sourceCheck });
  assert.equal(ok.include, true);
  assert.equal(ok.openDialog, false);
  assert.equal(ok.dice, 2);
  assert.equal(ok.stress, 1);
  assert.equal(ok.cardLabel, "Sneak +2d6 included");

  // Action dice never boost sneak-attack-typed damage (p.339, W1.6).
  assert.equal(damageBoostEligibility({ checkKind: "damage", damageProfile: { type: "sneak" } }).allowed, false);
});

test("W3.1(d): Sniper extends ranged Sneak Attack only for helpless/vulnerable — never for flanking (p.80, p.341)", () => {
  const sniper = makeAgent({
    system: {
      cqbRange: 30,
      classLevels: { scout: 4, sniper: 4 }
    }
  });
  const rifle = {
    name: "Sniper Rifle",
    system: { proficiency: "rifle", sizeHands: "L/2h", damage: "2d10", qualities: "", range: 50 }
  };
  const target = makeNpc({ uuid: "Actor.guard", visible: true, testUserPermission: () => true });

  // Beyond CQB (80 ft) with flanking ONLY -> MUST be refused!
  const flankedFar = evaluateQuickSneakAttack({
    attacker: sniper,
    weapon: rifle,
    target,
    sourceCheck: {
      successConfirmed: true,
      attackResolution: { hit: true, hits: 1 },
      attackContext: { targetFlanked: true, targetVitalsConfirmed: true, distanceFeet: 80, braced: true }
    }
  });
  assert.equal(flankedFar.include, false);
  assert.equal(flankedFar.openDialog, false);
  assert.match(flankedFar.cardLabel, /p\.341/);

  // Beyond CQB (80 ft) with vulnerable target -> allowed via Sniper extended range (4 * 50 = 200 ft)!
  const vulnerableFar = evaluateQuickSneakAttack({
    attacker: sniper,
    weapon: rifle,
    target,
    sourceCheck: {
      successConfirmed: true,
      attackResolution: { hit: true, hits: 1 },
      attackContext: { targetVulnerable: true, targetVitalsConfirmed: true, distanceFeet: 80, braced: true }
    }
  });
  assert.equal(vulnerableFar.include, true);
  assert.equal(vulnerableFar.braced, true);
  assert.equal(vulnerableFar.stress, 1);
});

test("W3.1(d): Bludgeon permits lethal-to-subdual Sneak Attack; hidden target immunity shows only GC review", () => {
  const bludgeonScout = makeAgent({
    system: {
      classLevels: { scout: 4 },
      activeFeatNames: ["Bludgeon"]
    }
  });
  const plainScout = makeAgent({
    system: {
      classLevels: { scout: 4 },
      activeFeatNames: []
    }
  });
  const baton = {
    name: "Heavy Club",
    system: { proficiency: "blunt", damage: "1d8", qualities: "" }
  };
  const target = makeNpc({ uuid: "Actor.guard", visible: true, testUserPermission: () => true });
  const baseCheck = {
    successConfirmed: true,
    attackResolution: { hit: true, hits: 1 },
    attackContext: { targetFlanked: true, targetVitalsConfirmed: true, damageConversion: "subdual" }
  };

  // Without Bludgeon: lethal-to-subdual conversion blocks Sneak Attack.
  const withoutBludgeon = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target,
    sourceCheck: baseCheck
  });
  assert.equal(withoutBludgeon.include, false);
  assert.match(withoutBludgeon.cardLabel, /Bludgeon/);

  // With Bludgeon: lethal-to-subdual conversion is allowed!
  const withBludgeon = evaluateQuickSneakAttack({
    attacker: bludgeonScout,
    weapon: baton,
    target,
    sourceCheck: baseCheck
  });
  assert.equal(withBludgeon.include, true);
  assert.equal(withBludgeon.stress, 1);

  // Unobservable NPC targets (immune OR non-immune) MUST produce the exact same player-facing "GC review"
  // so there is zero immunity oracle (§1.3).
  const construct = makeNpc({
    uuid: "Actor.drone",
    isOwner: false,
    visible: false,
    testUserPermission: () => false,
    system: { npcProfile: { enabled: true, qualities: [{ id: "construct" }] } }
  });
  const hiddenGuard = makeNpc({
    uuid: "Actor.hidden-guard",
    isOwner: false,
    visible: false,
    testUserPermission: () => false,
    system: { npcProfile: { enabled: true, qualities: [] } }
  });
  const immunePlayerView = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target: construct,
    viewerIsGM: false,
    sourceCheck: {
      successConfirmed: true,
      attackResolution: { hit: true, hits: 1 },
      attackContext: { targetFlanked: true, targetVitalsConfirmed: true }
    }
  });
  const nonImmunePlayerView = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target: hiddenGuard,
    viewerIsGM: false,
    sourceCheck: {
      successConfirmed: true,
      attackResolution: { hit: true, hits: 1 },
      attackContext: { targetFlanked: true, targetVitalsConfirmed: true }
    }
  });
  assert.equal(immunePlayerView.include, false);
  assert.equal(immunePlayerView.gcReview, true);
  assert.equal(immunePlayerView.cardLabel, "Sneak attack: GC review");
  assert.equal(nonImmunePlayerView.include, false);
  assert.equal(nonImmunePlayerView.gcReview, true);
  assert.equal(nonImmunePlayerView.cardLabel, "Sneak attack: GC review");
  assert.doesNotMatch(immunePlayerView.cardLabel, /immune|construct/i);

  // On the GC client, hidden immunity resolves privately while keeping "GC review" public.
  const gcView = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target: construct,
    viewerIsGM: true,
    sourceCheck: {
      successConfirmed: true,
      attackResolution: { hit: true, hits: 1 },
      attackContext: { targetFlanked: true, targetVitalsConfirmed: true }
    }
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
    sourceCheck: {
      successConfirmed: true,
      attackResolution: { hit: true, hits: 1 },
      attackContext: { targetFlanked: true }
    }
  });
  assert.equal(unknownVitals.openDialog, true);
  assert.equal(unknownVitals.focusField, "targetVitalsConfirmed");

  const multiHit = evaluateQuickSneakAttack({
    attacker: plainScout,
    weapon: baton,
    target,
    sourceCheck: {
      successConfirmed: true,
      attackResolution: { hit: true, hits: 2 },
      attackContext: { targetFlanked: true, targetVitalsConfirmed: true }
    }
  });
  assert.equal(multiHit.openDialog, true);
  assert.equal(multiHit.focusField, "attackDamageSourceUuid");
});

test("reconcileResolveDefense applies Sharpshooter Size reduction when quick Send Defense omitted it without double-subtracting", () => {
  // 1-click Send Defense N never saw hidden Sharpshooter Basics (reported sharpshooterSizeReduction = 0).
  const fromQuick = reconcileResolveDefense({
    baseDefense: 16,
    baseIncludesReportedCover: true,
    reportedDefense: { total: 16, cover: 0, coverBonus: 0, includedModifierIds: [] },
    sharpshooterSizeReduction: 1
  });
  assert.equal(fromQuick.sharpshooterDelta, 1);
  assert.equal(fromQuick.defense, 15);

  // Full Check Defense already subtracted Sharpshooter Size reduction (reported sharpshooterSizeReduction = 1).
  const fromFull = reconcileResolveDefense({
    baseDefense: 15,
    baseIncludesReportedCover: true,
    reportedDefense: { total: 15, cover: 0, coverBonus: 0, sharpshooterSizeReduction: 1, includedModifierIds: [] },
    sharpshooterSizeReduction: 1
  });
  assert.equal(fromFull.sharpshooterDelta, 0);
  assert.equal(fromFull.defense, 15);
});

test("reportIncomingDefense increments submissionSeq across 15 -> 17 -> 15 corrections and advances card revision", async () => {
  const prevGame = globalThis.game;
  const prevUi = globalThis.ui;
  const marks = [];
  const message = {
    id: "msg-seq",
    uuid: "ChatMessage.msg-seq",
    flags: { spycraft2: { checkKind: "attack", actorUuid: "Actor.att", attackContext: { revision: 1 } } },
    async update(patch) {
      if (patch["flags.spycraft2.incomingDefense"]) {
        marks.push(patch["flags.spycraft2.incomingDefense"]);
        message.flags.spycraft2.incomingDefense = patch["flags.spycraft2.incomingDefense"];
      }
    }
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
    await reportIncomingDefense(
      message,
      target,
      { total: 15, cover: { grade: 0, defenseBonus: 0 } },
      { evidence: "e1" }
    );
    await reportIncomingDefense(
      message,
      target,
      { total: 17, cover: { grade: 0, defenseBonus: 0 } },
      { evidence: "e2" }
    );
    await reportIncomingDefense(
      message,
      target,
      { total: 15, cover: { grade: 0, defenseBonus: 0 } },
      { evidence: "e3" }
    );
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

test("nextCardStep refuses stale revision after operationRevision or submissionSeq advances", () => {
  const prevGame = globalThis.game;
  const prevFromUuid = globalThis.fromUuidSync;
  const target = makeAgent({ uuid: "Actor.stale-t", isOwner: true });
  const attacker = makeNpc({ uuid: "Actor.stale-a", isOwner: false });
  globalThis.fromUuidSync = uuid => (uuid === target.uuid ? target : uuid === attacker.uuid ? attacker : null);
  globalThis.game = {
    user: { id: "p-1", isGM: false, active: true },
    users: [{ id: "p-1", isGM: false, active: true }]
  };
  try {
    const message = {
      id: "msg-stale",
      uuid: "ChatMessage.msg-stale",
      speaker: { alias: "Guard" },
      flags: {
        spycraft2: {
          checkKind: "attack",
          actorUuid: attacker.uuid,
          rawTotal: 15,
          effectiveTotal: 15,
          attackContext: { targetActorUuid: target.uuid, revision: 1 }
        }
      }
    };
    const initial = nextCardStep(message, { user: globalThis.game.user });
    assert.equal(initial.permission, "allowed");
    assert.equal(initial.expectedRevision, 1);

    // Simulate incomingDefense arriving -> bumps revision via submissionSeq.
    message.flags.spycraft2.incomingDefense = { targetUuid: target.uuid, total: 16, submissionSeq: 1 };
    const stale = nextCardStep(message, { user: globalThis.game.user, expectedRevision: 1 });
    assert.equal(stale.permission, "blocked");
    assert.match(stale.reason, /changed/i);
  } finally {
    globalThis.game = prevGame;
    globalThis.fromUuidSync = prevFromUuid;
  }
});
