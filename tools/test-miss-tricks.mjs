import test from "node:test";
import assert from "node:assert/strict";
import { missTrickPlan as plan, validateMissTrickSources as validate } from "../module/rules/miss-tricks.mjs";
import { weaponAttack } from "../module/rules/gear.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
import { clock, sword, prep } from "./fixtures/feint.mjs";
import { rollEvidence, rollEvidenceMatches } from "../module/rules/outcomes.mjs";
const flail = (patch = {}) => ({
    ...sword({ meleeFamily: "flail", proficiency: "exoticBlunt", qualities: "", ...patch }),
    name: "Flail"
  }),
  state = (names = ["Flail Basics", "Fencing Basics"]) => ({
    size: "Medium",
    bab: 3,
    activeFeatNames: names,
    classLevels: {},
    abilities: { str: { value: 14, mod: 2 }, dex: { value: 14, mod: 2 } },
    proficiencyTotals: { exoticBlunt: { proficient: true }, edged: { proficient: true } },
    conditionContext: {},
    wounds: { value: 4 },
    vitality: { value: 4 },
    actionDice: { value: 0 }
  }),
  profile = (s, w) =>
    weaponAttack(prep(s, [w]), { ...w.system, id: w.id }, cfg, "agent", {
      attackAction: "standard",
      cheapShotCombat: clock()
    }),
  input = (patch = {}) => ({
    trick: "doubleTwirl",
    opponentUuid: "Actor.opponent",
    sameTargetConfirmed: true,
    attackLegalConfirmed: true,
    immediateConfirmed: true,
    ...patch
  }),
  miss = (p, patch = {}) => ({
    actorUuid: "Actor.attacker",
    checkKind: "attack",
    checkMethod: "roll",
    resolved: true,
    successConfirmed: false,
    naturalDie: 10,
    error: 2,
    threat: 20,
    effectiveTotal: 12,
    weaponUuid: "Actor.feint.Item.sword",
    rollCombat: { id: clock().id, round: 3, combatantId: clock().combatantId },
    attackContext: { attackAction: "standard", missTrickSources: p },
    ...patch
  });
test("Double Twirl and Remiss require the used qualified family/readiness and effective FIN; no name inference or other held weapon substitution", () => {
  for (const w of [flail(), sword()]) {
    const p = profile(state(), w).missTrickSources;
    assert.deepEqual(p.sources, [w.system.meleeFamily === "flail" ? "doubleTwirl" : "remiss"]);
  }
  for (const patch of [
    { equipped: false },
    { carried: false },
    { destroyed: true },
    { reserve: true },
    { quantity: 0 },
    { meleeFamily: "" },
    { proficiency: "blunt" }
  ])
    assert.deepEqual(profile(state(), flail(patch)).missTrickSources.sources, []);
  assert.deepEqual(profile(state([]), flail()).missTrickSources.sources, []);
  assert.deepEqual(profile(state(), sword({ qualities: "" })).missTrickSources.sources, []);
  assert.deepEqual(
    profile(state(["Fencing Basics", "Finesse Basics"]), sword({ qualities: "", grantFinesse: true })).missTrickSources
      .sources,
    ["remiss"]
  );
  assert.deepEqual(profile(state(), sword({ sizeHands: "M/2h" })).missTrickSources.sources, []);
});
test("only a resolved Standard Attack miss without an error can trigger a same-opponent immediate final attack", () => {
  const s = state(),
    p = profile(s, flail()).missTrickSources,
    c = miss(p);
  assert.equal(plan(s, clock(), c, p, input()).trick, "doubleTwirl");
  for (const patch of [
    { resolved: false },
    { successConfirmed: true },
    { superseded: "other" },
    { naturalDie: 1 },
    { naturalDie: null },
    { effectiveTotal: -1 },
    { criticalFailure: true },
    { errorConfirmed: true },
    { attackContext: { ...c.attackContext, attackAction: "autofire" } },
    { attackContext: { ...c.attackContext, disarm: { active: true } } }
  ])
    assert.throws(() => plan(s, clock(), { ...c, ...patch }, p, input()));
  for (const patch of [
    { immediateConfirmed: false },
    { attackLegalConfirmed: false },
    { sameTargetConfirmed: "true" },
    { opponentUuid: "" }
  ])
    assert.throws(() => plan(s, clock(), c, p, input(patch)));
  assert.throws(() => plan(s, { ...clock(), turn: 1 }, c, p, input()));
  assert.throws(
    () =>
      plan({ ...s, refreshAction: { state: "waiting", combatId: clock().id, startRound: 3 } }, clock(), c, p, input()),
    /Refresh/
  );
  const known = { ...c, attackContext: { ...c.attackContext, cheapShot: { targetUuid: "Actor.known" } } };
  assert.throws(() => plan(s, clock(), known, p, input()), /original opponent/);
});
test("new zero-source receipts cannot gain eligibility later; old receipts require explicit historical GC facts and never override known targets/actions", () => {
  const s = state(),
    p = profile(s, flail()).missTrickSources,
    zero = profile(state([]), flail()).missTrickSources;
  assert.throws(() => plan(s, clock(), miss(zero), p, input()));
  const old = miss(p);
  delete old.attackContext.missTrickSources;
  assert.throws(() => plan(s, clock(), old, p, input()), /older card/);
  delete old.attackContext.attackAction;
  assert.equal(plan(s, clock(), old, p, input({ legacySourceConfirmed: true })).legacySourceConfirmed, true);
  old.attackContext.attackAction = "autofire";
  assert.throws(() => plan(s, clock(), old, p, input({ legacySourceConfirmed: true })));
});
test("source proof binds current owned identity, qualification, effective FIN, grip and combat without relaxing legitimate provisional error replacement", () => {
  const w = sword(),
    a = { type: "agent", uuid: "Actor.feint", items: [w], system: state() },
    p = profile(a.system, w).missTrickSources,
    context = {
      checkKind: "attack",
      weaponUuid: w.uuid,
      weaponProficiency: "edged",
      combat: clock(),
      attackContext: { hands: 1 }
    };
  a.items.get = id => a.items.find(i => i.id === id);
  validate(a, p, context);
  const legacy = structuredClone(p);
  legacy.version = 1;
  delete legacy.held;
  validate(a, legacy, context);
  w.system.qualities = "";
  assert.throws(() => validate(a, p, context));
  w.system.qualities = "FIN";
  a.system.activeFeatNames = [];
  assert.throws(() => validate(a, p, context));
  a.system = state();
  validate(a, p, { ...context, combat: { ...clock(), round: 4 } });
  const c = { checkKind: "attack", attackContext: { missTrickSources: p } },
    e = rollEvidence(c);
  assert.equal(rollEvidenceMatches(e, c), true);
  assert.equal(rollEvidenceMatches(e, { ...c, attackContext: {} }), false);
  const changed = structuredClone(c);
  changed.attackContext.missTrickSources.combat.round = 4;
  assert.equal(rollEvidenceMatches(e, changed), false);
});
await import("./fixtures/fatigue-actor.mjs");
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const { limitedUseAbilities } = await import("../module/rules/limited-uses.mjs");
const { takeMissTrick: take } = await import("../module/apps/miss-tricks.mjs");
let seq = 0;
foundry.utils.escapeHTML = String;
foundry.utils.randomID = () => "missTrick" + ++seq;
globalThis.ChatMessage = { getSpeaker: () => ({}) };
ui.notifications.warn = () => null;
function actor(trick = "doubleTwirl") {
  game.user = { id: "gc", isGM: true };
  const w = trick === "doubleTwirl" ? flail() : sword(),
    a = {
      uuid: "Actor.feint",
      type: "agent",
      isOwner: true,
      flags: {},
      system: { ...state(), resourceUses: {} },
      items: [w],
      usagePeriods: { round: "Combat.feint:3", combat: "Combat.feint", scene: "scene" },
      async update(patch) {
        for (const [path, value] of Object.entries(patch)) {
          const keys = path.split(".");
          let o = this;
          for (const key of keys.slice(0, -1)) o = o[key] ??= {};
          const key = keys.at(-1);
          if (key.startsWith("-=")) delete o[key.slice(2)];
          else o[key] = structuredClone(value);
        }
      }
    };
  a.items.get = id => a.items.find(i => i.id === id);
  a.participatingCombat = {
    id: clock().id,
    started: true,
    round: 3,
    turn: 0,
    turns: [{ id: clock().combatantId, actor: a }]
  };
  a.mentalLeapCombatContext = () => ({
    ...clock(),
    round: a.participatingCombat.round,
    turn: a.participatingCombat.turn
  });
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  a.actionDiceFundingSystem = a.system;
  a.weaponAttack = (w, o = {}) =>
    weaponAttack(prep(a.system, a.items), { ...w.system, id: w.id }, cfg, "agent", {
      ...o,
      cheapShotCombat: a.mentalLeapCombatContext()
    });
  a.useLimitedAbility = SpycraftActor.prototype.useLimitedAbility;
  a.rollAttack = (w, o) => SpycraftActor.prototype.rollAttack.call(a, w, o);
  a.rollCheck = async (formula, data, opts) => {
    await opts.validateFinalAttack?.();
    await a.drawHook?.();
    await opts.validateFinalAttack?.();
    if (a.cancel) return null;
    if (a.postError === "before") throw Error("unposted");
    const m = {
      id: "posted" + ++seq,
      uuid: "ChatMessage.posted" + seq,
      flags: { spycraft2: { ...opts, actorUuid: a.uuid, rollData: data } }
    };
    game.messages.push(m);
    if (a.postError === "after") throw Error("posted");
    return m;
  };
  const c = {
      ...miss(a.weaponAttack(w, { attackAction: "standard" }).missTrickSources),
      actorUuid: a.uuid,
      weaponUuid: w.uuid
    },
    m = {
      id: "miss",
      uuid: "ChatMessage.miss",
      visible: true,
      isContentVisible: true,
      flags: { spycraft2: c },
      async update(patch) {
        for (const [k, v] of Object.entries(patch)) this.flags.spycraft2[k.split(".").at(-1)] = structuredClone(v);
        return this;
      },
      async unsetFlag(scope, key) {
        delete this.flags[scope][key];
      }
    };
  game.messages = [m];
  game.messages.get = id => game.messages.find(m => m.id === id);
  game.actors = [
    { uuid: "Actor.opponent", type: "npc", isOwner: true, name: "Opponent", system: { npcType: "standard" } }
  ];
  game.combats = [];
  return a;
}
const request = (trick = "doubleTwirl") => ({ messageId: "miss", ...input({ trick }) });
test("Actor/resource controller supplies one immediate same-weapon/opponent final attack per miss across duplicate clicks for both tricks", async () => {
  for (const trick of ["doubleTwirl", "remiss"]) {
    const a = actor(trick),
      out = await Promise.allSettled([take(a, request(trick)), take(a, request(trick))]);
    assert.equal(game.messages.length, 2);
    assert.equal(out.filter(r => r.status === "fulfilled" && r.value?.id).length, 1);
    assert.equal(a.system.resourceUses.missTrick.used, 1);
    assert.equal(a.system.resourceUses.finalAttackRound.used, 1);
    assert.equal(game.messages[0].flags.spycraft2.missTrickUse.state, "posted");
    assert.equal(game.messages[1].flags.spycraft2.finalAttack.trick, trick);
    assert.equal(game.messages[1].flags.spycraft2.finalAttack.weaponUuid, a.items[0].uuid);
    assert.equal(game.messages[1].flags.spycraft2.finalAttack.opponentUuid, "Actor.opponent");
    assert.equal(a.system.actionDice.value, 0);
    assert.equal((await take(a, request(trick))).uuid, game.messages[1].uuid);
    assert.equal(game.messages.length, 2);
  }
});
test("unposted failures/cancellation refund only reserved counters; committed posting errors retain the original opportunity as used", async () => {
  for (const mode of ["cancel", "before", "after"]) {
    const a = actor();
    if (mode === "cancel") a.cancel = true;
    else a.postError = mode;
    const out = await Promise.allSettled([take(a, request())]);
    assert.equal(out[0].status, mode === "after" ? "fulfilled" : "rejected");
    assert.equal(a.system.resourceUses.missTrick?.used ?? 0, mode === "after" ? 1 : 0);
    assert.equal(a.system.resourceUses.finalAttackRound?.used ?? 0, mode === "after" ? 1 : 0);
    assert.equal(!!game.messages[0].flags.spycraft2.missTrickUse, mode === "after");
  }
});
test("source, trigger result, weapon, current Count and ownership drift reject posting without consuming another opportunity", async () => {
  for (const change of [
    a => (a.system.activeFeatNames = []),
    a => (a.items[0].system.meleeFamily = ""),
    a => (a.items[0].system.equipped = false),
    a => (a.participatingCombat.turn = 1),
    a => (a.isOwner = false),
    a => (game.messages[0].flags.spycraft2.successConfirmed = true),
    a => (game.actors = [])
  ]) {
    const a = actor();
    a.drawHook = () => change(a);
    await assert.rejects(take(a, request()));
    assert.equal(game.messages.length, 1);
    assert.equal(a.system.resourceUses.missTrick, undefined);
    assert.equal(a.system.resourceUses.finalAttackRound, undefined);
  }
});
test("the shared Nauseated allowance includes miss tricks and does not reset when the triggering source changes", async () => {
  const a = actor();
  a.system.resourceUses.finalAttackRound = { epoch: a.usagePeriods.round, used: 1 };
  a.system.conditionContext.nauseated = true;
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  assert.equal(await take(a, request()), null);
  assert.equal(game.messages.length, 1);
  assert.equal(a.system.resourceUses.missTrick, undefined);
  assert.equal(a.system.resourceUses.finalAttackRound.used, 1);
});
test("separate legal misses in the same round can each supply their own follow-up when Nauseated is absent", async () => {
  const a = actor();
  await take(a, request());
  const original = game.messages[0],
    second = {
      ...original,
      id: "miss2",
      uuid: "ChatMessage.miss2",
      flags: {
        spycraft2: {
          ...miss(a.weaponAttack(a.items[0], { attackAction: "standard" }).missTrickSources),
          actorUuid: a.uuid,
          weaponUuid: a.items[0].uuid
        }
      }
    };
  game.messages.push(second);
  await take(a, { ...request(), messageId: "miss2" });
  assert.equal(game.messages.length, 4);
  assert.equal(a.system.resourceUses.missTrick.used, 2);
  assert.equal(a.system.resourceUses.finalAttackRound.used, 2);
});
test("melee quick action controls default to Standard and preserve an explicit Other choice without accepting ranged or fabricated actions", async () => {
  const { quickAttackActionContent: content, quickAttackActionInput: parse } =
    await import("../module/apps/standard-attack-context.mjs");
  assert.match(content(), /value="standard" selected/);
  assert.match(content({ attackAction: "standard" }), /value="standard" selected/);
  assert.match(content({ attackAction: "other" }), /value="other" selected/);
  assert.deepEqual(parse({}), {});
  assert.deepEqual(parse({ attackAction: "standard", aimed: true, bonus: 99 }), { attackAction: "standard" });
  for (const value of ["autofire", "", null, true, 1]) assert.throws(() => parse({ attackAction: value }));
  const w = flail(),
    other = { ...sword({ useHands: 2 }), id: "other" };
  assert.deepEqual(
    weaponAttack(prep(state(), [w, other]), { ...w.system, id: w.id }, cfg, "agent", {
      attackAction: "standard",
      cheapShotCombat: clock()
    }).missTrickSources.sources,
    []
  );
});
test("a reservation write that persists and then rejects clears missTrickUse so a retry can proceed", async () => {
  const a = actor(),
    m = game.messages[0],
    realUpdate = m.update.bind(m);
  let failOnce = true;
  m.update = async patch => {
    await realUpdate(patch);
    if (failOnce) {
      failOnce = false;
      throw Error("lost response");
    }
    return m;
  };
  await assert.rejects(take(a, request()), /lost response/);
  assert.equal(m.flags.spycraft2.missTrickUse, undefined);
  assert.equal(a.system.resourceUses.missTrick, undefined);
  await take(a, request());
  assert.equal(m.flags.spycraft2.missTrickUse.state, "posted");
});
