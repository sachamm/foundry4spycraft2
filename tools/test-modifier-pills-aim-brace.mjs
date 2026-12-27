import test from "node:test";
import assert from "node:assert/strict";
import {
  NEVER_REMEMBERED,
  choiceKey,
  forgetChoices,
  rememberChoices,
  rememberedChoices,
  verifyVehicleMounted
} from "../module/apps/remembered-choices.mjs";
import {
  combineEnvironmentModifiers,
  pillAccessibleName,
  resolveModifierPrecedence
} from "../module/apps/modifier-pills.mjs";
import { evaluateTakeFixedGate, resolveSkillCheck } from "../module/rules/skills.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import {
  aimActionCost,
  aimAfterActionRefund,
  braceAfterActionRefund,
  createAimState,
  createBraceState,
  reconcileStanceAfterMovementUndo,
  revalidateAimState,
  revalidateBraceState,
  targetWithinBraceCone
} from "../module/rules/combat-actions.mjs";
import {
  handleTokenMoveStances,
  reconcileAimBraceAfterMovementUndo,
  reconcileAimBraceOnReload,
  reconcileInvalidatedStancesAfterRefund
} from "../module/apps/called-shot.mjs";

const ENV_FIELDS = [
  "ambientLight",
  "obscurant",
  "obscurantDensity",
  "underwater",
  "vehicleMounted",
  "blinded",
  "deafened",
  "targetVulnerable",
  "targetProneNonAdjacent",
  "targetCrouchedNonAdjacent",
  "inCombat",
  "bound",
  "coverOverride",
  "precipitationOverride",
  "stormOverride"
];

test("W2.2(a): NEVER_REMEMBERED purges all environmental, condition, and mount fields", () => {
  const key = choiceKey("attack", { uuid: "Actor.agent1" }, "weapon1");
  forgetChoices(key);
  const input = { fireMode: "burst" };
  for (const field of ENV_FIELDS) {
    assert.equal(NEVER_REMEMBERED.test(field), true, `${field} must match NEVER_REMEMBERED`);
    input[field] = field === "ambientLight" ? "dim" : true;
  }
  rememberChoices(key, input);
  const kept = rememberedChoices(key);
  assert.deepEqual(kept, { fireMode: "burst" });
  forgetChoices(key);
});

test("W2.2(a): verifyVehicleMounted requires an installed mount and an aboard gunner/driver", () => {
  const vehicle = {
    uuid: "Actor.veh1",
    type: "vehicle",
    items: [{ id: "w1", uuid: "Actor.veh1.Item.w1" }],
    system: {
      driver: "Actor.driver",
      occupants: [{ uuid: "Actor.gunner", role: "crew" }]
    }
  };
  const resolveUuid = uuid => (uuid === vehicle.uuid ? vehicle : null);
  const mountedItem = {
    flags: { spycraft2: { mountedOn: { vehicleUuid: vehicle.uuid, itemUuid: "Actor.veh1.Item.w1" } } }
  };
  assert.equal(verifyVehicleMounted({ uuid: "Actor.driver" }, mountedItem, { resolveUuid }).verified, true);
  assert.equal(verifyVehicleMounted({ uuid: "Actor.gunner" }, mountedItem, { resolveUuid }).verified, true);
  // Not aboard the vehicle -> refused
  assert.equal(verifyVehicleMounted({ uuid: "Actor.bystander" }, mountedItem, { resolveUuid }).verified, false);
  // Weapon removed from vehicle -> refused
  const unmountedItem = {
    flags: { spycraft2: { mountedOn: { vehicleUuid: vehicle.uuid, itemUuid: "Actor.veh1.Item.removed" } } }
  };
  assert.equal(verifyVehicleMounted({ uuid: "Actor.gunner" }, unmountedItem, { resolveUuid }).verified, false);
  // Non-weapon vehicle item with matching UUID -> refused (P3 #4)
  const vehicleWithNonWeapon = {
    ...vehicle,
    items: [{ id: "g1", uuid: "Actor.veh1.Item.g1", type: "gear" }]
  };
  assert.equal(
    verifyVehicleMounted(
      { uuid: "Actor.gunner" },
      {
        type: "weapon",
        flags: { spycraft2: { mountedOn: { vehicleUuid: vehicle.uuid, itemUuid: "Actor.veh1.Item.g1" } } }
      },
      { resolveUuid: uuid => (uuid === vehicle.uuid ? vehicleWithNonWeapon : null) }
    ).verified,
    false
  );
  // Plain carried weapon without mountedOn flag -> refused
  assert.equal(verifyVehicleMounted({ uuid: "Actor.gunner" }, { flags: {} }, { resolveUuid }).verified, false);
});

test("W2.2(b): modifier pill precedence and mandatory-condition GC approval gate", () => {
  const chain = [
    { source: "unknown", label: "Cover", value: "unknown" },
    { source: "sheet", label: "Cover", value: "quarter" },
    { source: "map", label: "Cover", value: "half" },
    { source: "region", label: "Cover", value: "threeQuarters" },
    { source: "gcRuling", label: "Cover", value: "total" }
  ];
  assert.equal(resolveModifierPrecedence(chain).resolved.source, "gcRuling");
  assert.equal(resolveModifierPrecedence(chain.slice(0, 4)).resolved.source, "region");
  assert.equal(resolveModifierPrecedence(chain.slice(0, 3)).resolved.source, "map");
  assert.equal(resolveModifierPrecedence(chain.slice(0, 2)).resolved.source, "sheet");

  // Player attempting to untick a mandatory sheet condition triggers GC approval instead of applying.
  const mandatoryEdit = resolveModifierPrecedence(
    [
      { source: "sheet", label: "Blinded", active: true, mandatory: true },
      { source: "human", label: "Blinded", active: false }
    ],
    { isGM: false }
  );
  assert.equal(mandatoryEdit.blockedByGCApproval, true);
  assert.equal(mandatoryEdit.resolved.active, true);

  // GC unticks freely.
  const gmEdit = resolveModifierPrecedence(
    [
      { source: "sheet", label: "Blinded", active: true, mandatory: true },
      { source: "human", label: "Blinded", active: false }
    ],
    { isGM: true }
  );
  assert.equal(gmEdit.blockedByGCApproval, false);
  assert.equal(gmEdit.resolved.source, "human");
  assert.equal(gmEdit.resolved.active, false);
});

test("W2.2(b): W2.1(b) Region + map combination keeps unknown as unknown unless max grade is known", () => {
  // Cover: max(wall, region) and names each source.
  const combinedCover = combineEnvironmentModifiers({
    wallCover: { status: "known", grade: 1, id: "quarter", sourceLabel: "Wall" },
    regionCover: { status: "known", grade: 2, id: "half", sources: [{ name: "Barricade", grade: 2 }] }
  });
  assert.equal(combinedCover.length, 1);
  assert.equal(combinedCover[0].value, "half");
  assert.equal(combinedCover[0].unknown, false);
  assert.match(combinedCover[0].sourceLabel, /Wall/);
  assert.match(combinedCover[0].sourceLabel, /Barricade/);
  assert.match(pillAccessibleName(combinedCover[0]), /Half cover.*Defense.*Wall.*Barricade/);

  // Unknown wall + non-max region stays unknown, blocks 1-click, and preserves minimum known grade (P2 #2).
  const unknownCover = combineEnvironmentModifiers({
    wallCover: { status: "unknown", grade: null, id: "unknown", sourceLabel: "Wall" },
    regionCover: { status: "known", grade: 2, id: "half", sources: [{ name: "Barricade", grade: 2 }] }
  });
  assert.equal(unknownCover[0].unknown, true);
  assert.equal(unknownCover[0].blocksOneClick, true);
  assert.equal(unknownCover[0].fieldValue, "half");
  assert.match(unknownCover[0].label, /\? Cover not measured/);

  // Unknown wall + Total cover region (max grade 4) resolves to Total and does NOT block 1-click.
  const totalCover = combineEnvironmentModifiers({
    wallCover: { status: "unknown", grade: null, id: "unknown", sourceLabel: "Wall" },
    regionCover: { status: "known", grade: 4, id: "total", sources: [{ name: "Vault Door", grade: 4 }] }
  });
  assert.equal(totalCover[0].unknown, false);
  assert.equal(totalCover[0].blocksOneClick, false);
  assert.equal(totalCover[0].value, "total");

  // Concealed aggregate region cover never leaks its grade or label (P3 #1).
  const concealedAgg = combineEnvironmentModifiers({
    wallCover: { status: "known", grade: 0, id: "none", sourceLabel: "Wall" },
    regionCover: { status: "known", grade: 3, id: "threeQuarters", sourceLabel: "Secret Bunker", concealed: true }
  });
  assert.equal(concealedAgg.length, 0);

  // Obscurants: same-kind takes max; cross-kind adds; concealed sources ignored.
  const obscurants = combineEnvironmentModifiers({
    mapObscurants: [{ kind: "fog", density: "light", sourceLabel: "Map Fog" }],
    regionObscurants: [
      { kind: "smoke", density: "dense", sourceLabel: "Smoke Grenade" },
      { kind: "rain", density: "moderate", sourceLabel: "Downpour" },
      { kind: "storm", density: "heavy", sourceLabel: "Secret Storm", concealed: true }
    ]
  });
  assert.equal(obscurants.length, 2);
  const fogSmoke = obscurants.find(p => p.bucket === "fogSmoke");
  const precip = obscurants.find(p => p.bucket === "precipitation");
  assert.equal(fogSmoke?.value, "smoke:dense");
  assert.equal(precip?.value, "rain:moderate");
});

test("W2.2(c): Take 10 / Take 20 gate blocks combat actions, opposed, cooperative, Concentration, Shaken, worsened error; defaults off in combat", () => {
  assert.equal(evaluateTakeFixedGate({ method: "take10", combatAction: true }).allowed, false);
  assert.equal(evaluateTakeFixedGate({ method: "take10", checkKind: "attack" }).allowed, false);
  assert.equal(evaluateTakeFixedGate({ method: "take10", opposed: true }).allowed, false);
  assert.equal(evaluateTakeFixedGate({ method: "take20", cooperative: true }).allowed, false);
  assert.equal(evaluateTakeFixedGate({ method: "take10", tags: "Concentration" }).allowed, false);
  for (const grade of [1, 2, 3, 4]) {
    assert.equal(evaluateTakeFixedGate({ method: "take10", shakenGrade: grade }).allowed, false);
  }
  assert.equal(evaluateTakeFixedGate({ method: "take10", error: 2, maxError: 1 }).allowed, false);

  // In combat: off by default, GC can allow when no hard block exists.
  const inCombatDefault = evaluateTakeFixedGate({ method: "take10", inCombat: true, gcAllowed: false });
  assert.equal(inCombatDefault.allowed, false);
  assert.equal(inCombatDefault.gcOverridable, true);
  assert.equal(evaluateTakeFixedGate({ method: "take10", inCombat: true, gcAllowed: true }).allowed, true);
  // Even with GC allowed in combat, hard blocks (opposed/Shaken) still block!
  assert.equal(
    evaluateTakeFixedGate({ method: "take10", inCombat: true, gcAllowed: true, opposed: true }).allowed,
    false
  );

  // Verify resolveSkillCheck enforces in-combat default off and GC allowance.
  const skillState = {
    activeFeatNames: [],
    skillTotals: {
      analysis: {
        name: "Analysis",
        ranks: 5,
        cap: 60,
        threat: 20,
        totals: [{ ability: "int", total: 8 }],
        bonusEntries: []
      }
    }
  };
  const appraise = cfg.skills.analysis.checks.find(c => c.id === "appraise");
  const blockedInCombat = resolveSkillCheck(skillState, "analysis", appraise, {
    method: "take10",
    safeToTake: true,
    gearStatus: "available",
    inCombat: true
  });
  assert.equal(blockedInCombat.blocked, true);
  const allowedByGC = resolveSkillCheck(skillState, "analysis", appraise, {
    method: "take10",
    safeToTake: true,
    gearStatus: "available",
    inCombat: true,
    gcTakingPermissionConfirmed: true
  });
  assert.equal(allowedByGC.blocked, false);
});

test("W2.2(d): Persistent Aim & Brace lifecycle, dynamic Aim cost, displacement/cone validation, refunds, and Undo/reload reconciliation", async () => {
  // Dynamic Aim action cost (untrained = Full, trained = Half, p.354).
  assert.equal(aimActionCost({ trained: true }), "half");
  assert.equal(aimActionCost({ trained: false }), "full");

  const combat = { id: "c1", uuid: "Combat.c1", started: true, round: 2 };
  const euclidFeet = (a, b) => Math.hypot((b.x - a.x) / 20, (b.y - a.y) / 20); // 100px = 5 ft

  const aim = createAimState({
    origin: { x: 200, y: 100, elevation: 0 },
    weaponUuid: "Actor.a1.Item.w1",
    combatUuid: combat.uuid,
    combatId: combat.id,
    round: 2,
    attackerTokenUuid: "Scene.s1.Token.atk",
    targetTokenUuid: "Scene.s1.Token.tgt",
    targetUuid: "Actor.tgt",
    targetAt: { uuid: "Scene.s1.Token.tgt", x: 200, y: 100, elevation: 0 },
    actionCost: "full",
    actionReceipt: { combatantUuid: "Combat.c1.Combatant.1", firstPip: 0, cost: 2, round: 2, receiptId: "r1" }
  });
  assert.equal(aim.actionCost, "full");
  assert.equal(aim.weaponUuid, "Actor.a1.Item.w1");
  assert.equal(aim.combatUuid, "Combat.c1");
  assert.equal(aim.targetTokenUuid, "Scene.s1.Token.tgt");

  // Aim stays valid at <= 5 ft displacement (100 px), ends at > 5 ft (200 px = 10 ft).
  assert.equal(
    revalidateAimState(aim, { combat, targetPos: { x: 300, y: 100, elevation: 0 }, distanceFn: euclidFeet }).valid,
    true
  );
  assert.equal(
    revalidateAimState(aim, { combat, targetPos: { x: 400, y: 100, elevation: 0 }, distanceFn: euclidFeet }).ended,
    true
  );

  // Brace: attacker movement ends Brace; declared 90° cone (±45°) allows inside, rejects outside without ending Brace.
  const brace = createBraceState({
    origin: { x: 100, y: 100, elevation: 0 },
    weaponUuid: "Actor.a1.Item.w1",
    combatUuid: combat.uuid,
    combatId: combat.id,
    round: 2,
    attackerTokenUuid: "Scene.s1.Token.atk",
    orientation: 0, // facing +X (east)
    surface: true,
    actionReceipt: { combatantUuid: "Combat.c1.Combatant.1", firstPip: 1, cost: 1, round: 2, receiptId: "r2" }
  });
  assert.equal(targetWithinBraceCone(brace.origin, { x: 300, y: 150 }, 0), true);
  assert.equal(targetWithinBraceCone(brace.origin, { x: 100, y: 300 }, 0), false);
  const outsideCone = revalidateBraceState(brace, {
    combat,
    attackerPos: { x: 100, y: 100, elevation: 0 },
    targetPos: { x: 100, y: 300, elevation: 0 },
    distanceFn: euclidFeet
  });
  assert.equal(outsideCone.valid, false);
  assert.equal(outsideCone.ended, false);
  assert.equal(outsideCone.reason, "outside-cone");

  const movedAttacker = revalidateBraceState(brace, {
    combat,
    attackerPos: { x: 200, y: 100, elevation: 0 },
    distanceFn: euclidFeet
  });
  assert.equal(movedAttacker.valid, false);
  assert.equal(movedAttacker.ended, true);

  // Action refund: refunding earlier pip shifts firstPip; refunding own pip clears Brace/Aim.
  const shiftedBrace = braceAfterActionRefund(brace, {
    combatId: combat.id,
    round: 2,
    combatantUuid: "Combat.c1.Combatant.1",
    index: 0
  });
  assert.equal(shiftedBrace.actionReceipt.firstPip, 0);
  assert.equal(
    braceAfterActionRefund(shiftedBrace, {
      combatId: combat.id,
      round: 2,
      combatantUuid: "Combat.c1.Combatant.1",
      index: 0
    }),
    null
  );
  assert.equal(
    aimAfterActionRefund(aim, {
      combatId: combat.id,
      round: 2,
      combatantUuid: "Combat.c1.Combatant.1",
      index: 1
    }),
    null
  );

  // Movement Undo reconciliation restores Aim/Brace when token returns to valid position.
  const restored = reconcileStanceAfterMovementUndo({
    kind: "brace",
    cleared: brace,
    currentPos: { x: 100, y: 100, elevation: 0 },
    combat,
    distanceFn: euclidFeet
  });
  assert.equal(restored, brace);

  // Reload reconciliation clears stale Aim/Brace flags when target/attacker displaced or action refunded.
  const flags = { aim, brace };
  const fakeActor = {
    uuid: "Actor.a1",
    getFlag: (_ns, k) => flags[k] ?? null,
    setFlag: async (_ns, k, v) => {
      flags[k] = v;
    },
    unsetFlag: async (_ns, k) => {
      delete flags[k];
    }
  };
  const reloadRes = await reconcileAimBraceOnReload(fakeActor, {
    combat,
    tokens: [
      { uuid: "Scene.s1.Token.tgt", x: 500, y: 100, elevation: 0 },
      { uuid: "Scene.s1.Token.atk", x: 100, y: 100, elevation: 0 }
    ],
    actionsUsed: 2,
    grid: { size: 100, distance: 5 }
  });
  assert.equal(reloadRes.aimValid, false);
  assert.equal(flags.aim, undefined);
  assert.equal(reloadRes.braceValid, true);
  assert.ok(flags.brace);

  // No-op when no stashed invalidated stance exists.
  const undoNoop = await reconcileAimBraceAfterMovementUndo(fakeActor, { x: 200, y: 100, elevation: 0 }, { combat });
  assert.equal(undoNoop.restoredAim, false);

  // Multi-combat reload reconciliation: viewing a different active combat never clears a valid stance (P2 #5).
  const combatOther = { id: "c2", uuid: "Combat.c2", started: true, round: 1 };
  const priorGame = globalThis.game;
  globalThis.game = {
    user: { id: "u1", isGM: true, active: true },
    users: [{ id: "u1", isGM: true, active: true }],
    combat: combatOther,
    combats: new Map([
      [combat.id, combat],
      [combatOther.id, combatOther]
    ]),
    actors: []
  };
  try {
    const multiFlags = { aim: { ...aim }, brace: { ...brace } };
    const multiActor = {
      uuid: "Actor.multi",
      isOwner: true,
      testUserPermission: () => true,
      getFlag: (_ns, k) => multiFlags[k] ?? null,
      setFlag: async (_ns, k, v) => {
        multiFlags[k] = v;
      },
      unsetFlag: async (_ns, k) => {
        delete multiFlags[k];
      }
    };
    const multiRes = await reconcileAimBraceOnReload(multiActor, {
      tokens: [
        { uuid: "Scene.s1.Token.tgt", x: 200, y: 100, elevation: 0 },
        { uuid: "Scene.s1.Token.atk", x: 100, y: 100, elevation: 0 }
      ],
      grid: { size: 100, distance: 5 }
    });
    assert.equal(multiRes.aimValid, true);
    assert.equal(multiRes.braceValid, true);
    assert.ok(multiFlags.aim);
    assert.ok(multiFlags.brace);

    // Live updateToken invalidation followed by movement Undo restores Aim & Brace (P2 #4).
    globalThis.game.actors = [multiActor];
    const tgtToken = {
      uuid: "Scene.s1.Token.tgt",
      name: "Target",
      actor: { uuid: "Actor.tgt" },
      x: 200,
      y: 100,
      elevation: 0,
      parent: { grid: { size: 100, distance: 5 }, tokens: [] }
    };
    // Target moves 10 ft away -> clears Aim and stashes it.
    handleTokenMoveStances(tgtToken, { x: 400, y: 100 });
    await Promise.resolve();
    assert.equal(multiFlags.aim, undefined);
    // Movement Undo returns target to origin -> restores Aim.
    handleTokenMoveStances(tgtToken, { x: 200, y: 100 }, { isUndo: true });
    await Promise.resolve();
    assert.ok(multiFlags.aim);

    // Move away, refund originating action, then Undo movement -> Aim stays cleared (P2 #7).
    handleTokenMoveStances(tgtToken, { x: 400, y: 100 });
    await Promise.resolve();
    assert.equal(multiFlags.aim, undefined);
    reconcileInvalidatedStancesAfterRefund(multiActor.uuid, {
      combatId: combat.id,
      round: 2,
      combatantUuid: "Combat.c1.Combatant.1",
      index: 0
    });
    handleTokenMoveStances(tgtToken, { x: 200, y: 100 }, { isUndo: true });
    await Promise.resolve();
    assert.equal(multiFlags.aim, undefined);

    // Deleted combat clears orphaned stance on reload AND blocks movement Undo resurrection (P2 #8 / review P2).
    handleTokenMoveStances(tgtToken, { x: 400, y: 100 });
    await Promise.resolve();
    globalThis.game.combats.delete(combat.id);
    handleTokenMoveStances(tgtToken, { x: 200, y: 100 }, { isUndo: true });
    await Promise.resolve();
    assert.equal(multiFlags.aim, undefined);
    const deletedRes = await reconcileAimBraceOnReload(multiActor, {
      tokens: [{ uuid: "Scene.s1.Token.atk", x: 100, y: 100, elevation: 0 }],
      grid: { size: 100, distance: 5 }
    });
    assert.equal(deletedRes.braceValid, false);
    assert.equal(multiFlags.brace, undefined);
  } finally {
    globalThis.game = priorGame;
  }
});
