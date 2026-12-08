import test from "node:test";
import assert from "node:assert/strict";
import { combatMovementPlan } from "../module/rules/combat-movement.mjs";
import { mobileOffensePlan as plan } from "../module/rules/mobile-offense.mjs";
import { takeMobileOffense as take } from "../module/apps/mobile-offense.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { weaponAttack } from "../module/rules/gear.mjs";
import { checkFlavor, rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import "./fixtures/fatigue-actor.mjs"; // sets up the Foundry stand-ins this file relies on

const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const clock = () => ({ id: "combat", started: true, round: 1, turn: 1, combatantId: "own", ownTurnIndex: 1 }),
  sys = () => ({
    level: 3,
    size: "Medium",
    speed: 30,
    canRun: true,
    postureMovement: { standardMove: true },
    activeFeatNames: ["Combat Mobility", "Mobile Offense"],
    classLevels: {},
    abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { value: 14, mod: 2 }])),
    bab: 3,
    conditionContext: {},
    proficiencyTotals: { handgun: { proficient: true } },
    resourceUses: {},
    actionDice: { value: 0, max: 3 },
    wounds: { value: 4 }
  }),
  input = () => ({
    weaponId: "gun",
    moveDistanceFeet: 30,
    attackAtFeet: 15,
    moveConfirmed: true,
    routeConfirmed: true,
    distanceFeet: 5
  }),
  td = () => ({
    id: "defense",
    combatId: "combat",
    combatantId: "own",
    startRound: 1,
    dueRound: 2,
    actionConfirmed: true,
    movement: { distanceFeet: 60, maximumFeet: 60, routeConfirmed: true }
  });
test("Mobile Offense permits every point of the Standard Move, including endpoints and zero-distance moves, without granting a move or accepting Run", () => {
  for (const p of [0, 0.5, 15, 30]) assert.equal(plan(sys(), clock(), { ...input(), attackAtFeet: p }).attackAtFeet, p);
  assert.ok(plan(sys(), clock(), { ...input(), moveDistanceFeet: 0, attackAtFeet: 0 }));
  for (const patch of [
    { attackAtFeet: -1 },
    { attackAtFeet: 31 },
    { moveDistanceFeet: 31 },
    { moveDistanceFeet: NaN },
    { moveConfirmed: false },
    { routeConfirmed: false },
    { movementKind: "run" },
    { movementKind: "withdraw" }
  ])
    assert.throws(() => plan(sys(), clock(), { ...input(), ...patch }));
  assert.throws(() => plan({ ...sys(), activeFeatNames: [] }, clock(), input()));
  assert.throws(() => plan(sys(), { ...clock(), started: false }, input()));
});
test("a legitimate off-Count Standard Move requires its grant source and the same confirmed immediate movement context", () => {
  assert.throws(() => plan(sys(), { ...clock(), turn: 0 }, input()), /source/);
  const p = plan(
    sys(),
    { ...clock(), turn: 0 },
    { ...input(), offCountMoveSource: "A Press half action used for this Standard Move" }
  );
  assert.match(p.offCountMoveSource, /Press/);
  assert.throws(() => plan(sys(), { ...clock(), turn: 0 }, { ...input(), offCountMoveSource: "x".repeat(301) }));
});
test("Total Defense only supplies its already-recorded included Standard Move, preserving current Speed and original route rather than granting another action or replaying an old round", () => {
  const s = { ...sys(), totalDefense: td() },
    i = { ...input(), movementKind: "totalDefense", moveDistanceFeet: 60, attackAtFeet: 30 };
  const p = plan(s, clock(), i);
  assert.equal(p.maximumMoveFeet, 60);
  assert.equal(p.sourceSpeed, 30);
  assert.equal(p.originId, "defense");
  for (const patch of [
    { totalDefense: null },
    { totalDefense: { ...td(), startRound: 0 } },
    { totalDefense: { ...td(), id: "" } },
    { totalDefense: { ...td(), actionConfirmed: false } },
    { speed: 20 }
  ])
    assert.throws(() => plan({ ...s, ...patch }, clock(), i));
  assert.throws(() => plan(s, { ...clock(), round: 2, turn: 0 }, { ...i, offCountMoveSource: "Other move" }));
  assert.throws(() => plan(s, clock(), { ...i, moveDistanceFeet: 30 }));
  assert.throws(() => plan(sys(), clock(), i));
  assert.throws(() => plan(s, clock(), { ...input(), moveDistanceFeet: 60, attackAtFeet: 30 }));
});
test("movement restrictions govern the trigger, including threatening adjacency, stopping, incapacities, posture and Refresh forfeiture", () => {
  assert.ok(plan(sys(), clock(), { ...input(), adjacentThreateningOpponent: true }));
  assert.throws(() => plan(sys(), clock(), { ...input(), passesThreateningAdjacency: true }), /Stop/);
  for (const c of ["held", "pinned", "sleeping", "dead", "stunned", "paralyzed", "dazed"])
    assert.throws(() => plan({ ...sys(), conditionContext: { [c]: true } }, clock(), input()));
  assert.throws(() => plan({ ...sys(), postureMovement: { standardMove: false } }, clock(), input()));
  assert.throws(() =>
    plan({ ...sys(), refreshAction: { state: "waiting", combatId: "combat", startRound: 1 } }, clock(), input())
  );
});
let seq = 0;
foundry.utils.escapeHTML = String;
foundry.utils.randomID = () => "mobile" + ++seq;
ui.notifications.warn = () => null;
globalThis.ChatMessage = { getSpeaker: () => ({}) };
function actor(max = 4) {
  game.user = { id: "gc", isGM: true, targets: new Set() };
  const t = {
      id: "target",
      uuid: "Actor.target",
      documentName: "Actor",
      name: "Standard target",
      type: "npc",
      system: { npcType: "standard" },
      visible: true,
      isOwner: false
    },
    a = {
      id: "self",
      uuid: "Actor.self",
      type: "agent",
      isOwner: true,
      flags: {},
      system: sys(),
      items: [
        {
          id: "gun",
          uuid: "Actor.self.Item.gun",
          name: "Handgun",
          type: "weapon",
          system: {
            proficiency: "handgun",
            weaponCategory: "servicePistol",
            sizeHands: "D/1h",
            fireMode: "single",
            fireModes: ["single"],
            equipped: true,
            carried: true,
            quantity: 1,
            damage: "1d6",
            range: 50,
            recoil: 0,
            errorThreat: "1/20"
          }
        }
      ],
      usagePeriods: { combat: "combat", round: "combat:1" },
      async update(p) {
        for (const [path, value] of Object.entries(p)) {
          const keys = path.split(".");
          let o = this;
          for (const k of keys.slice(0, -1)) o = o[k] ??= {};
          const k = keys.at(-1);
          if (k.startsWith("-=")) delete o[k.slice(2)];
          else o[k] = structuredClone(value);
        }
      }
    };
  a.system.actionDice.max = max;
  a.items.get = id => a.items.find(i => i.id === id);
  a.participatingCombat = {
    id: "combat",
    started: true,
    round: 1,
    turn: 1,
    turns: [
      { id: "other", actor: t },
      { id: "own", actor: a }
    ]
  };
  a.specs = () => (a.system.limitedUses = limitedUseAbilities(a.system, [], cfg));
  a.specs();
  a.actionDiceFundingSystem = a.system;
  a.weaponAttack = (w, opts) => weaponAttack(a.system, w.system, cfg, "agent", opts);
  a.useLimitedAbility = SpycraftActor.prototype.useLimitedAbility;
  a.rollAttack = (w, opts) => SpycraftActor.prototype.rollAttack.call(a, w, opts);
  a.rollCheck = async (formula, data, opts) => {
    await opts.validateFinalAttack?.();
    await a.drawHook?.();
    await opts.validateFinalAttack?.();
    if (a.cancel) return null;
    if (a.postError === "before") throw Error("unposted");
    const m = { id: "posted" + ++seq, flags: { spycraft2: { ...opts, actorUuid: a.uuid, rollData: data } } };
    game.messages.push(m);
    if (a.postError === "after") throw Error("posted");
    return m;
  };
  game.actors = [a, t];
  globalThis.fromUuid = async uuid => game.actors.find(a => a.uuid === uuid);
  game.messages = [];
  game.messages.get = id => game.messages.find(m => m.id === id);
  a.target = t;
  a.nextRound = () => {
    a.participatingCombat.round++;
    a.usagePeriods.round = a.participatingCombat.id + ":" + a.participatingCombat.round;
  };
  return a;
}

test("real reservations allow only one move-triggered final Standard Attack per round, even if another move or source reacquisition follows, and spend no dice under Shaken IV", async () => {
  const a = actor();
  a.system.conditionContext.shakenGrade = 4;
  await Promise.all([take(a, input()), take(a, input())]);
  assert.equal(game.messages.length, 1);
  assert.equal(a.system.resourceUses.mobileOffense.used, 1);
  const c = game.messages[0].flags.spycraft2;
  assert.equal(c.finalAttack.source, "mobileOffense");
  assert.equal(c.attackContext.attackAction, "standard");
  assert.equal(c.rollData.total, 1);
  assert.equal(a.system.actionDice.value, 0);
  a.system.activeFeatNames = ["Combat Mobility"];
  a.specs();
  a.system.activeFeatNames.push("Mobile Offense");
  a.specs();
  await take(a, { ...input(), moveDistanceFeet: 20 });
  assert.equal(game.messages.length, 1);
  a.nextRound();
  await take(a, input());
  assert.equal(game.messages.length, 2);
  assert.deepEqual(a.system.resourceUses.mobileOffense, { epoch: "combat:2", used: 1 });
});
test("current route Speed, feat source, recorded Total Defense, ownership, Count and weapon changes during RNG reject stale benefits and refund their own use", async () => {
  for (const change of [
    a => (a.system.speed = 10),
    a => (a.system.activeFeatNames = []),
    a => (a.isOwner = false),
    a => (a.participatingCombat.turn = 0),
    a => (a.items[0].system.equipped = false)
  ]) {
    const a = actor();
    a.drawHook = () => change(a);
    await assert.rejects(take(a, input()));
    assert.equal(a.system.resourceUses.mobileOffense, undefined);
    assert.equal(game.messages.length, 0);
  }
  const a = actor();
  a.system.totalDefense = td();
  a.drawHook = () => (a.system.totalDefense.id = "changed");
  await assert.rejects(take(a, { ...input(), movementKind: "totalDefense", moveDistanceFeet: 60, attackAtFeet: 30 }));
  assert.equal(a.system.resourceUses.mobileOffense, undefined);
});
test("technical failures and cancellation restore only this round slot, while committed response failure retains the unique final attack receipt", async () => {
  for (const mode of ["cancel", "before", "after"]) {
    const a = actor();
    a.system.resourceUses.other = { epoch: "keep", used: 3 };
    if (mode === "cancel") a.cancel = true;
    else a.postError = mode;
    const out = await Promise.allSettled([take(a, input())]);
    assert.equal(out[0].status, mode === "after" ? "fulfilled" : "rejected");
    assert.equal(a.system.resourceUses.mobileOffense?.used ?? 0, mode === "after" ? 1 : 0);
    assert.deepEqual(a.system.resourceUses.other, { epoch: "keep", used: 3 });
  }
});
test("bad typed fields and nested declarations reject before reservation, and final evidence binds the move route and attack point", async () => {
  for (const patch of [
    { moveDistanceFeet: true },
    { attackAtFeet: "" },
    { distanceFeet: undefined },
    { oneInAMillion: true },
    { disarm: true }
  ]) {
    const a = actor();
    await assert.rejects(take(a, { ...input(), ...patch }));
    assert.equal(a.system.resourceUses.mobileOffense, undefined);
  }
  const a = actor(),
    m = await take(a, input()),
    c = m.flags.spycraft2,
    e = rollEvidence(c);
  assert.match(checkFlavor(c), /Mobile Offense: final Standard Attack at 15 ft/);
  assert.equal(c.finalAttack.weaponUuid, "Actor.self.Item.gun");
  c.finalAttack.attackAtFeet = 10;
  assert.equal(rollEvidenceMatches(e, c), false);
});

test("a prohibited Standard Move cannot become legal by choosing zero distance, while Total Defense without its optional move remains available", () => {
  const s = { ...sys(), postureMovement: { standardMove: false } };
  assert.throws(() => plan(s, clock(), { ...input(), moveDistanceFeet: 0, attackAtFeet: 0 }), /posture/);
  assert.throws(
    () => combatMovementPlan(s, { action: "standardMove", distanceFeet: 0, routeConfirmed: true }),
    /posture/
  );
  assert.equal(combatMovementPlan(s, { action: "totalDefense", distanceFeet: 0, routeConfirmed: true }).dodgeBonus, 4);
});
