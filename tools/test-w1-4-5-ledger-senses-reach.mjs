/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */
import test from "node:test";
import assert from "node:assert/strict";
import {
  MODIFIER_IDS,
  attackAppliedModifierIds,
  reconcileAttackDefenseModifiers
} from "../module/rules/attack-defense-ledger.mjs";
import {
  PRECIPITATION,
  STORM_CONDITIONS,
  UNDERWATER_VISIBILITY,
  isVisuallyBlinded,
  sensoryDefensePlan
} from "../module/rules/senses.mjs";
import { incomingDefensePlan } from "../module/rules/defense.mjs";
import { checkedDefenseInput } from "../module/rules/damage-application.mjs";
import {
  NON_ENGAGING_CONDITIONS,
  engagedInMelee,
  flankingEligibilityPlan,
  tokenReachFeet
} from "../module/rules/map.mjs";

const baseSystem = (overrides = {}) => ({
  abilities: { wis: { value: 10, mod: 0 }, dex: { value: 12, mod: 1 } },
  defense: { total: 14, base: 10, dexterity: 1, classBonus: 2, size: 0, dodgeBonuses: 1, dodgeLost: 0 },
  activeFeatNames: [],
  classOptionSelections: [],
  originEffects: [],
  conditionContext: {},
  ...overrides
});

test("W1.4 modifier ledger prevents double-counting pinned/crouched/prone and reconciles reported cover and sensory Defense", () => {
  const attackCheck = {
    attackContext: { ranged: false, targetPinnedAdjacent: true },
    pinnedTargetBonus: 4
  };
  assert.deepEqual(attackAppliedModifierIds(attackCheck), [MODIFIER_IDS.PINNED_ADJACENT_MELEE]);

  const defensePlan = {
    pinnedAttackerBonus: 4,
    crouchedAttackerPenalty: 0,
    proneAttackerPenalty: 0,
    blindedAttackerBonus: 2,
    helplessAttackerBonus: 4,
    vulnerable: true
  };
  const reconciled = reconcileAttackDefenseModifiers({
    check: attackCheck,
    defensePlan,
    reportedDefense: {
      total: 20,
      cover: 2,
      coverBonus: 4,
      sensoryDefenseBonus: 4,
      includedModifierIds: [MODIFIER_IDS.COVER, MODIFIER_IDS.SENSORY_DEFENSE]
    },
    measuredCoverBonus: 4,
    resolvedCoverBonus: 4,
    measuredSensoryDefense: 4,
    resolvedSensoryDefense: 4
  });

  // Pinned +4 was already on the attack roll -> dropped; only blinded (+2) and helpless (+4) are new attack bonuses.
  assert.deepEqual(reconciled.droppedAttackDuplicates, [MODIFIER_IDS.PINNED_ADJACENT_MELEE]);
  assert.equal(reconciled.netAttackDelta, 6);
  // Cover (+4) and sensory (+4) were already in reported Defense -> net delta is 0 (no double-add).
  assert.equal(reconciled.netCoverDelta, 0);
  assert.equal(reconciled.netSensoryDelta, 0);
  assert.equal(reconciled.netDefenseDelta, 0);

  // Overriding sensory Defense from measured +4 to +2 produces net delta -2 and preserves both measured & applied values.
  const overridden = reconcileAttackDefenseModifiers({
    check: { attackContext: { ranged: true, targetProneNonAdjacent: true }, targetPosturePenalty: -2 },
    defensePlan: { proneAttackerPenalty: -2 },
    reportedDefense: { total: 18, sensoryDefenseBonus: 4, includedModifierIds: [MODIFIER_IDS.SENSORY_DEFENSE] },
    measuredSensoryDefense: 4,
    resolvedSensoryDefense: 2
  });
  assert.deepEqual(overridden.droppedAttackDuplicates, [MODIFIER_IDS.PRONE_RANGED_NON_ADJACENT]);
  assert.equal(overridden.netAttackDelta, 0);
  assert.equal(overridden.netSensoryDelta, -2);
  assert.equal(overridden.measuredSensoryDefense, 4);
  assert.equal(overridden.appliedSensoryDefense, 2);

  // incomingDefensePlan includes cover + sensoryDefenseBonus in total and emits canonical includedModifierIds.
  const inc = incomingDefensePlan(baseSystem(), { cover: { sceneryCover: 1 }, sensoryDefenseBonus: 2 });
  assert.equal(inc.total, 14 + 2 + 2);
  assert.ok(inc.includedModifierIds.includes(MODIFIER_IDS.COVER));
  assert.ok(inc.includedModifierIds.includes(MODIFIER_IDS.SENSORY_DEFENSE));
  const parsed = checkedDefenseInput(
    {
      attackContext: { targetActorUuid: "Actor.t1" },
      incomingDefense: {
        targetUuid: "Actor.t1",
        total: 18,
        cover: 1,
        coverBonus: 2,
        sensoryDefenseBonus: 2,
        includedModifierIds: inc.includedModifierIds
      }
    },
    "Actor.t1"
  );
  assert.equal(parsed.defense, 14);
  assert.equal(parsed.coverBonus, 2);
  assert.equal(parsed.sensoryDefense, 2);
});

test("W1.4 sensoryDefensePlan covers Table 5.14 light/fog/rain/snow/storm/underwater, <0 ft. blindness, and Decision D ruling 5", () => {
  assert.ok(PRECIPITATION.heavyRain && STORM_CONDITIONS.storm && UNDERWATER_VISIBILITY.murky);

  // Blindness starts strictly BELOW 0 ft., never at 0 ft. (S4-OB9).
  assert.equal(isVisuallyBlinded(60, -60), false, "0 ft. effective visual range is NOT blinded");
  assert.equal(isVisuallyBlinded(60, -61), true, "below 0 ft. effective visual range IS blinded");

  // Same-kind overlays take max; different kinds (dim light +2, moderate fog +2, heavy rain +4, storm +4) ADD.
  const combined = sensoryDefensePlan(baseSystem({ abilities: { wis: { value: 20, mod: 5 } } }), {
    ambientLight: "dim",
    fogSmokes: [
      { obscurant: "fog", obscurantDensity: "light" },
      { obscurant: "fog", obscurantDensity: "moderate" }
    ],
    precipitation: ["lightRain", "heavyRain"],
    storm: true
  });
  assert.equal(combined.blinded, false);
  assert.equal(combined.environmentalDefenseTotal, 2 + 2 + 4 + 4);
  assert.equal(combined.targetDefenseBonus, 12);

  // Decision D ruling 5: when Blinded, target Defense takes max(8, environmentalTotal), NEVER 8 + environmentalTotal.
  const blindedInDim = sensoryDefensePlan(baseSystem(), { ambientLight: "dim", blinded: true });
  assert.equal(blindedInDim.blinded, true);
  assert.equal(blindedInDim.attackerVulnerable, true);
  assert.equal(blindedInDim.attackerHalfSpeed, true);
  assert.equal(blindedInDim.targetDefenseBonus, 8, "Blinded + Dim light (+2) takes max(8, 2) = 8, not 10");

  const blindedInExtreme = sensoryDefensePlan(baseSystem(), {
    ambientLight: "faint",
    obscurant: "fog",
    obscurantDensity: "dense",
    storm: true,
    blinded: true
  });
  assert.equal(blindedInExtreme.environmentalDefenseTotal, 12);
  assert.equal(blindedInExtreme.targetDefenseBonus, 12, "Blinded + environmental 12 takes max(8, 12) = 12, not 20");

  // Low-Light Vision ignores faint/dim light Defense bonuses.
  const llv = sensoryDefensePlan(
    baseSystem({ classOptionSelections: [{ classId: "scout", name: "Low-Light Vision" }] }),
    { ambientLight: "faint" }
  );
  assert.equal(llv.targetDefenseBonus, 0);

  // Night Training waives pitch-dark blindness within 10 ft. while able to hear AND strips pitch-dark +8 Defense.
  const nt = sensoryDefensePlan(baseSystem({ activeFeatNames: ["Night Training"] }), {
    ambientLight: "none",
    targetCharacter: true,
    distanceFeet: 10
  });
  assert.equal(nt.nightTrainingException, true);
  assert.equal(nt.blinded, false);
  assert.equal(nt.targetDefenseBonus, 0);

  // Night Training also waives range-induced blindness (< 0 ft. effective range) while retaining fog's +4 Defense.
  const ntRange = sensoryDefensePlan(
    baseSystem({ abilities: { wis: { value: 3, mod: -4 } }, activeFeatNames: ["Night Training"] }),
    {
      obscurant: "fog",
      obscurantDensity: "dense",
      targetCharacter: true,
      distanceFeet: 5
    }
  );
  assert.equal(ntRange.nightTrainingException, true);
  assert.equal(ntRange.blinded, false);
  assert.equal(ntRange.targetDefenseBonus, 4);
});

test("W1.5 engagedInMelee honors character Reach, wall obstruction and full p.326 inactive list (Decision D ruling 7)", () => {
  const reachActor = {
    system: { reachFeet: 5 },
    items: [{ type: "weapon", system: { equipped: true, carried: true, qualities: "RCH (+5 ft.)" } }]
  };
  assert.equal(tokenReachFeet(reachActor), 10);

  // Prepared Large character Reach (`system.reach: 2` squares = 10 ft.) applies even without a Reach weapon.
  const largeActor = { type: "agent", system: { reach: 2 }, items: [] };
  assert.equal(tokenReachFeet(largeActor), 10);

  // Untrained Reach weapon grants no extra Reach; trained Reach weapon adds its full RCH distance (p.302).
  const polearm = {
    type: "weapon",
    system: { equipped: true, carried: true, proficiency: "exoticEdged", qualities: "RCH (+10 ft.)" }
  };
  const untrainedAgent = {
    type: "agent",
    system: { reach: 1, proficiencyTotals: { exoticEdged: { proficient: false } } },
    items: [polearm]
  };
  const trainedAgent = {
    type: "agent",
    system: { reach: 1, proficiencyTotals: { exoticEdged: { proficient: true } } },
    items: [polearm]
  };
  assert.equal(tokenReachFeet(untrainedAgent), 5);
  assert.equal(tokenReachFeet(trainedAgent), 15);

  const hero = { id: "h", box: { x: 0, y: 0, width: 5, height: 5, elevation: 0 }, disposition: 1, reachFeet: 10 };
  const foeAt10 = {
    id: "f",
    box: { x: 10, y: 0, width: 5, height: 5, elevation: 0 },
    disposition: -1,
    statuses: new Set()
  };

  // Within hero's 10-ft. Reach -> engaged; with 5-ft. Reach -> not engaged.
  assert.equal(engagedInMelee(hero, [foeAt10]), true);
  assert.equal(engagedInMelee({ ...hero, reachFeet: 5 }, [foeAt10]), false);

  // Wall obstruction cancels engagement.
  assert.equal(engagedInMelee(hero, [foeAt10], { wallBlocked: () => true }), false);

  // Every condition in NON_ENGAGING_CONDITIONS cancels engagement.
  for (const cond of NON_ENGAGING_CONDITIONS) {
    assert.equal(
      engagedInMelee(hero, [{ ...foeAt10, statuses: new Set([cond]) }]),
      false,
      `${cond} opponent must not engage in melee`
    );
  }
});

test("W1.5 flankingEligibilityPlan enforces own Reach (Decision D ruling 1), obstruction, immunities and player confidentiality", () => {
  const target = {
    id: "t",
    box: { x: 10, y: 0, width: 5, height: 5, elevation: 0 },
    disposition: -1,
    isNpc: true,
    cannotBeFlanked: false,
    whirlingStance: false,
    careerLevel: 6,
    immunityRevealed: false
  };
  const attacker = {
    id: "a",
    box: { x: 5, y: 0, width: 5, height: 5, elevation: 0 },
    disposition: 1,
    reachFeet: 5,
    cqbFeet: 30,
    statuses: new Set()
  };
  // Partner stands 10 ft. opposite with a 10-ft. Reach melee weapon (Decision D ruling 1).
  const reachPartner = {
    id: "p1",
    name: "Reach Ally",
    box: { x: 20, y: 0, width: 5, height: 5, elevation: 0 },
    disposition: 1,
    reachFeet: 10,
    cqbFeet: 30,
    canFlankMelee: true,
    canFlankRanged: false,
    seenByViewer: true,
    statuses: new Set()
  };

  // Qualifies from partner's own 10-ft. Reach.
  const ok = flankingEligibilityPlan({ attacker, target, partners: [reachPartner], melee: true, attackerReachFeet: 5 });
  assert.equal(ok.flanked, true);
  assert.equal(ok.visibleFlankers.length, 1);

  // Fails if partner has only 5-ft. Reach and no ranged weapon.
  const shortReach = flankingEligibilityPlan({
    attacker,
    target,
    partners: [{ ...reachPartner, reachFeet: 5 }],
    melee: true,
    attackerReachFeet: 5
  });
  assert.equal(shortReach.flanked, false);

  // Fails if wall blocks partner-to-target or partner is grappling.
  assert.equal(
    flankingEligibilityPlan({
      attacker,
      target,
      partners: [reachPartner],
      melee: true,
      wallBlocked: p => p.id === "p1"
    }).flanked,
    false
  );
  assert.equal(
    flankingEligibilityPlan({
      attacker,
      target,
      partners: [{ ...reachPartner, statuses: new Set(["held"]) }],
      melee: true
    }).flanked,
    false
  );

  // Foundry document-hidden (staged/unrevealed) tokens NEVER grant flanking for either players or GC.
  const docHiddenPartner = { ...reachPartner, id: "p-doc-hid", name: "Staged", hidden: true, seenByViewer: false };
  const gcDocHidden = flankingEligibilityPlan({
    attacker,
    target,
    partners: [docHiddenPartner],
    melee: true,
    viewerIsGM: true
  });
  assert.equal(gcDocHidden.flanked, false);
  assert.equal(gcDocHidden.privateFlanked, false);
  assert.equal(gcDocHidden.hiddenFlankerCount, 0);

  // In-fiction hidden/invisible partner: never leaks onto public `flanked`; GC sees privateFlanked + requiresPrivateGCReview.
  const hiddenPartner = {
    ...reachPartner,
    id: "p-hid",
    name: "Ghost",
    hidden: false,
    seenByViewer: false,
    statuses: new Set(["hidden"])
  };
  const playerView = flankingEligibilityPlan({
    attacker,
    target,
    partners: [hiddenPartner],
    melee: true,
    viewerIsGM: false
  });
  assert.equal(playerView.flanked, false);
  assert.equal(playerView.visibleFlankers.length, 0);
  assert.equal(playerView.hiddenFlankerCount, 0);
  assert.equal(playerView.requiresPrivateGCReview, true);

  const gcView = flankingEligibilityPlan({
    attacker,
    target,
    partners: [hiddenPartner],
    melee: true,
    viewerIsGM: true
  });
  assert.equal(gcView.flanked, false, "hidden-only contributor must not leak into public flanked");
  assert.equal(gcView.privateFlanked, true);
  assert.equal(gcView.hiddenFlankerCount, 1);
  assert.equal(gcView.requiresPrivateGCReview, true);

  // Solo (un-flanked) attack against an unrevealed Uncanny Dodge target never triggers immunity or GC review.
  const uncannyTarget = { ...target, cannotBeFlanked: true, immunityRevealed: false };
  const soloUncanny = flankingEligibilityPlan({
    attacker,
    target: uncannyTarget,
    partners: [],
    melee: true,
    viewerIsGM: false
  });
  assert.equal(soloUncanny.flanked, false);
  assert.equal(soloUncanny.requiresPrivateGCReview, false);
  assert.equal(soloUncanny.immunityPrivate, false);
  assert.equal(soloUncanny.immunityBlocked, false);

  // Unrevealed NPC Uncanny Dodge: hidden from player (private GC review), blocked for GC.
  const playerUncanny = flankingEligibilityPlan({
    attacker,
    target: uncannyTarget,
    partners: [reachPartner],
    melee: true,
    viewerIsGM: false
  });
  assert.equal(playerUncanny.immunityBlocked, false, "unrevealed NPC immunity must not leak to player");
  assert.equal(playerUncanny.immunityPrivate, true);
  assert.equal(playerUncanny.requiresPrivateGCReview, true);

  const gcUncanny = flankingEligibilityPlan({
    attacker,
    target: uncannyTarget,
    partners: [reachPartner],
    melee: true,
    viewerIsGM: true
  });
  assert.equal(gcUncanny.flanked, false);
  assert.equal(gcUncanny.immunityBlocked, true);

  // Whirling Stance: lower-level attacker blocked; peer/higher attacker keeps flanking.
  const whirlingTarget = { ...target, whirlingStance: true, careerLevel: 6, immunityRevealed: true };
  assert.equal(
    flankingEligibilityPlan({
      attacker,
      target: whirlingTarget,
      partners: [reachPartner],
      melee: true,
      attackerLevel: 5,
      viewerIsGM: true
    }).flanked,
    false
  );
  assert.equal(
    flankingEligibilityPlan({
      attacker,
      target: whirlingTarget,
      partners: [reachPartner],
      melee: true,
      attackerLevel: 6,
      viewerIsGM: true
    }).flanked,
    true
  );
});

test("W1.4 sensoryDefenseFromCheck reads attackContext.sensoryConditions frozen at attack time", async () => {
  const { installFoundry } = await import("./lib/fake-foundry.mjs");
  const world = installFoundry({ user: { id: "gm", isGM: true } });
  try {
    const { sensoryDefenseFromCheck } = await import("../module/apps/damage-application.mjs");
    // Attacker was blinded at attack time (recorded in attackContext.sensoryConditions), later cured before Resolve.
    const curedAttacker = {
      system: { abilities: { wis: { value: 10, mod: 0 } }, conditionContext: { blinded: false } }
    };
    const frozenBlind = sensoryDefenseFromCheck(
      { attackContext: { sensoryConditions: { blinded: true, deafened: false } } },
      curedAttacker
    );
    assert.equal(frozenBlind.blinded, true);
    assert.equal(frozenBlind.targetDefenseBonus, 8);

    // Attacker was NOT blinded at attack time, later blinded before Resolve: frozen false prevents false +8.
    const newlyBlindAttacker = {
      system: { abilities: { wis: { value: 10, mod: 0 } }, conditionContext: { blinded: true } }
    };
    const frozenClear = sensoryDefenseFromCheck(
      { attackContext: { sensoryConditions: { blinded: false, deafened: false } } },
      newlyBlindAttacker
    );
    assert.equal(frozenClear.blinded, false);
    assert.equal(frozenClear.targetDefenseBonus, 0);

    // Night Training hearing exception applies only to characters, never to vehicles/objects (p.207).
    const ntAttacker = {
      system: {
        abilities: { wis: { value: 10, mod: 0 } },
        activeFeatNames: ["Night Training"],
        conditionContext: { blinded: true }
      }
    };
    const vehicleTarget = { uuid: "Actor.veh", type: "vehicle", system: {} };
    const vsVehicle = sensoryDefenseFromCheck(
      { attackContext: { distanceFeet: 5, sensoryConditions: { blinded: true, deafened: false } } },
      ntAttacker,
      { target: vehicleTarget }
    );
    assert.equal(vsVehicle.blinded, true);
    assert.equal(vsVehicle.targetDefenseBonus, 8);

    // NPC with active Whirling Stance and effectiveThreatLevel (no agent `level`) never throws in measureAttack.
    const { measureAttack } = await import("../module/apps/map.mjs");
    const whirlingNpc = {
      uuid: "Actor.whirl-npc",
      name: "Blade",
      type: "npc",
      hasPlayerOwner: false,
      statuses: new Set(),
      items: [],
      system: {
        reach: 1,
        effectiveThreatLevel: 6,
        combatStance: { active: true, key: "whirling", name: "Whirling Stance" },
        activeFeatNames: ["Whirling Stance"]
      },
      getActiveTokens: () => [whirlTok]
    };
    const whirlTok = {
      id: "t-whirl",
      name: "Blade",
      visible: true,
      document: { id: "t-whirl", x: 100, y: 0, width: 1, height: 1, elevation: 0, disposition: -1, hidden: false },
      actor: whirlingNpc
    };
    const prevCanvasWhirl = globalThis.canvas;
    const prevTargets = game.user.targets;
    try {
      const heroTok = {
        id: "t-hero",
        name: "Hero",
        visible: true,
        document: { id: "t-hero", x: 0, y: 0, width: 1, height: 1, elevation: 0, disposition: 1, hidden: false },
        actor: {
          uuid: "Actor.hero",
          name: "Hero",
          type: "agent",
          statuses: new Set(),
          items: [],
          system: { reach: 1, level: 4 },
          getActiveTokens: () => [heroTok]
        }
      };
      globalThis.canvas = {
        ready: true,
        grid: { size: 100, distance: 5 },
        scene: { grid: { distance: 5, diagonals: 4 } },
        tokens: { placeables: [heroTok, whirlTok] }
      };
      game.user.targets = new Set([whirlTok]);
      const m = measureAttack(heroTok.actor, { melee: true });
      assert.ok(m, "NPC with Whirling Stance and effectiveThreatLevel must not throw in measureAttack");

      // Player-view measureAttack must be completely indistinguishable between an unrevealed immune NPC and an
      // identical non-immune NPC (no flankingPrivateGCReview, privateFlanked, hiddenFlankerCount, or immunity fields).
      const prevGM = game.user.isGM;
      game.user.isGM = false;
      try {
        const partnerTok = {
          id: "t-part",
          name: "Partner",
          visible: true,
          document: { id: "t-part", x: 200, y: 0, width: 1, height: 1, elevation: 0, disposition: 1, hidden: false },
          actor: {
            uuid: "Actor.part",
            name: "Partner",
            type: "agent",
            statuses: new Set(),
            items: [],
            system: { reach: 1, level: 4 }
          }
        };
        const plainNpc = {
          uuid: "Actor.plain-npc",
          name: "Guard",
          type: "npc",
          hasPlayerOwner: false,
          statuses: new Set(),
          items: [],
          system: { reach: 1, effectiveThreatLevel: 6 },
          getActiveTokens: () => [plainTok]
        };
        const plainTok = {
          id: "t-plain",
          name: "Guard",
          visible: true,
          document: { id: "t-plain", x: 100, y: 0, width: 1, height: 1, elevation: 0, disposition: -1, hidden: false },
          actor: plainNpc
        };
        globalThis.canvas.tokens.placeables = [heroTok, whirlTok, partnerTok];
        game.user.targets = new Set([whirlTok]);
        const mImmune = measureAttack(heroTok.actor, { melee: true });
        globalThis.canvas.tokens.placeables = [heroTok, plainTok, partnerTok];
        game.user.targets = new Set([plainTok]);
        const mPlain = measureAttack(heroTok.actor, { melee: true });
        assert.equal("flankingPrivateGCReview" in mImmune, false);
        assert.equal("privateFlanked" in mImmune, false);
        assert.equal("hiddenFlankerCount" in mImmune, false);
        assert.equal("flankingImmunityBlocked" in mImmune, false);
        const stripTarget = obj => {
          const { targetName: _n, targetActorUuid: _u, ...rest } = obj;
          return rest;
        };
        assert.deepEqual(stripTarget(mImmune), stripTarget(mPlain));
      } finally {
        game.user.isGM = prevGM;
      }
    } finally {
      globalThis.canvas = prevCanvasWhirl;
      game.user.targets = prevTargets;
    }

    // Private GC flanking resolution: unrevealed NPC Uncanny Dodge cancels a player's declared +2 flank (+2 Defense
    // on GC client, blocked on player client) and a hidden ally grants −2 Defense privately on GC client.
    const { resolveFlankingAdjustment } = await import("../module/apps/damage-application.mjs");
    const prevCanvas = globalThis.canvas;
    try {
      const makeTok = (id, x, y, disposition, actor, extra = {}) => ({
        id,
        name: actor.name,
        visible: extra.visible ?? true,
        document: { id, x, y, width: 1, height: 1, elevation: 0, disposition, hidden: extra.hidden ?? false },
        actor
      });
      const atkActor = {
        uuid: "Actor.atk",
        name: "Agent",
        type: "agent",
        statuses: new Set(),
        items: [],
        system: { reach: 1, level: 4 },
        getActiveTokens: () => [atkTok]
      };
      const immuneNpc = {
        uuid: "Actor.npc",
        name: "Boss",
        type: "npc",
        hasPlayerOwner: false,
        statuses: new Set(),
        items: [],
        system: { reach: 1, threatLevel: 8, classLevels: { intruder: 8 } },
        getActiveTokens: () => [npcTok]
      };
      const visibleAlly = {
        uuid: "Actor.ally",
        name: "Partner",
        type: "agent",
        statuses: new Set(),
        items: [],
        system: { reach: 1, level: 4 }
      };
      const hiddenAlly = {
        uuid: "Actor.ghost",
        name: "Ghost",
        type: "agent",
        statuses: new Set(["hidden"]),
        items: [],
        system: { reach: 1, level: 4 }
      };
      const atkTok = makeTok("t-atk", 0, 0, 1, atkActor);
      const npcTok = makeTok("t-npc", 100, 0, -1, immuneNpc);
      const allyTok = makeTok("t-ally", 200, 0, 1, visibleAlly);
      const ghostTok = makeTok("t-ghost", 200, 0, 1, hiddenAlly);
      globalThis.canvas = {
        ready: true,
        grid: { size: 100, distance: 5 },
        scene: { grid: { distance: 5, diagonals: 4 } },
        tokens: { placeables: [atkTok, npcTok, allyTok] }
      };
      const declaredFlankCheck = { attackContext: { ranged: false, targetFlanked: true } };
      const playerBlocked = resolveFlankingAdjustment(declaredFlankCheck, atkActor, immuneNpc, {
        viewerIsGM: false,
        tokenId: "t-atk"
      });
      assert.equal(playerBlocked.blockedForPlayer, true);
      const gmCancel = resolveFlankingAdjustment(declaredFlankCheck, atkActor, immuneNpc, {
        viewerIsGM: true,
        tokenId: "t-atk"
      });
      assert.equal(gmCancel.requiresPrivateGCReview, true);
      assert.equal(gmCancel.defenseAdjustment, 2);
      assert.equal(gmCancel.hideDefense, true);

      // Hidden ally on non-immune target: undeclared flank gets −2 Defense adjustment on GC client.
      const normalNpc = {
        uuid: "Actor.mook",
        name: "Mook",
        type: "npc",
        hasPlayerOwner: false,
        statuses: new Set(),
        items: [],
        system: { reach: 1, level: 2 },
        getActiveTokens: () => [mookTok]
      };
      const mookTok = makeTok("t-mook", 100, 0, -1, normalNpc);
      globalThis.canvas.tokens.placeables = [atkTok, mookTok, ghostTok];
      const undeclaredCheck = { attackContext: { ranged: false, targetFlanked: false } };
      const gmHidden = resolveFlankingAdjustment(undeclaredCheck, atkActor, normalNpc, {
        viewerIsGM: true,
        tokenId: "t-atk"
      });
      assert.equal(gmHidden.requiresPrivateGCReview, true);
      assert.equal(gmHidden.defenseAdjustment, -2);
      assert.equal(gmHidden.hideDefense, true);

      // Deliberately declined visible flanking (hiddenFlankerCount === 0) must NOT trigger private GC override.
      globalThis.canvas.tokens.placeables = [atkTok, mookTok, allyTok];
      const declinedVisible = resolveFlankingAdjustment(undeclaredCheck, atkActor, normalNpc, {
        viewerIsGM: true,
        tokenId: "t-atk"
      });
      assert.equal(declinedVisible.requiresPrivateGCReview, false);
      assert.equal(declinedVisible.defenseAdjustment, 0);

      // Wolfpack Basics melee (+4) and ranged (+1) use actual flanking bonus rather than hardcoded ±2.
      const wolfpackAtk = {
        ...atkActor,
        system: { ...atkActor.system, activeFeatNames: ["Wolfpack Basics"] }
      };
      globalThis.canvas.tokens.placeables = [atkTok, npcTok, allyTok];
      const gmWolfpack = resolveFlankingAdjustment(
        { attackContext: { ranged: false, targetFlanked: true, flanking: { attackBonus: 4 } } },
        wolfpackAtk,
        immuneNpc,
        { viewerIsGM: true, tokenId: "t-atk" }
      );
      assert.equal(gmWolfpack.defenseAdjustment, 4);

      const rangedAtkTok = makeTok("t-ratk", -100, 0, 1, atkActor);
      const rangedActor = { ...atkActor, getActiveTokens: () => [rangedAtkTok] };
      rangedAtkTok.actor = rangedActor;
      globalThis.canvas.tokens.placeables = [rangedAtkTok, npcTok, allyTok];
      const gmRanged = resolveFlankingAdjustment(
        {
          weaponProficiency: "handgun",
          attackContext: { ranged: true, targetFlanked: true, distanceFeet: 10, flanking: { attackBonus: 1 } }
        },
        rangedActor,
        immuneNpc,
        { viewerIsGM: true, tokenId: "t-ratk" }
      );
      assert.equal(gmRanged.defenseAdjustment, 1);

      // Large attacker (system.reach: 2 = 10 ft.) and Dueling Basics plan object both reach 10 ft. at resolution time.
      const largeAtkTok = makeTok("t-latk", -100, 0, 1, {
        ...atkActor,
        system: { reach: 2, level: 4 },
        getActiveTokens: () => [largeAtkTok]
      });
      globalThis.canvas.tokens.placeables = [largeAtkTok, npcTok, allyTok];
      const gmLarge = resolveFlankingAdjustment(
        { attackContext: { ranged: false, targetFlanked: true } },
        largeAtkTok.actor,
        immuneNpc,
        { viewerIsGM: true, tokenId: "t-latk" }
      );
      assert.equal(gmLarge.requiresPrivateGCReview, true);
      assert.equal(gmLarge.defenseAdjustment, 2);

      const duelingAtkTok = makeTok("t-datk", -100, 0, 1, {
        ...atkActor,
        system: { reach: 1, level: 4, activeFeatNames: ["Dueling Basics"] },
        getActiveTokens: () => [duelingAtkTok]
      });
      globalThis.canvas.tokens.placeables = [duelingAtkTok, npcTok, allyTok];
      const gmDuelingPlan = resolveFlankingAdjustment(
        {
          attackContext: {
            ranged: false,
            targetFlanked: true,
            duelingReach: { extraReachFeet: 5, blocked: false, note: "Dueling Basics" }
          }
        },
        duelingAtkTok.actor,
        immuneNpc,
        { viewerIsGM: true, tokenId: "t-datk" }
      );
      assert.equal(gmDuelingPlan.requiresPrivateGCReview, true);
      assert.equal(gmDuelingPlan.defenseAdjustment, 2);
    } finally {
      globalThis.canvas = prevCanvas;
    }
  } finally {
    world.restore();
  }
});
