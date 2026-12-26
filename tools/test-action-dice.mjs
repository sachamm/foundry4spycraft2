import test from "node:test";
import assert from "node:assert/strict";
import {
  actionDieBoostPlan,
  actionDieBoostResult,
  generousBoostPlan,
  pointmanLevel,
  improvedFortuneBonus
} from "../module/rules/action-dice.mjs";
import { resolveSkillResult } from "../module/rules/checks.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";
const system = (cores = []) => ({
  coreClassIds: cores,
  abilities: { int: { mod: 4 } },
  actionDice: { value: 5, die: 6, bonus: 2, explodeAt: 5 },
  activeFeatNames: []
});
const check = {
  checkKind: "skill",
  ability: "int",
  skillKey: "analysis",
  checkId: "appraise",
  rawTotal: 43,
  naturalDie: 17,
  threat: 20,
  error: 1,
  cap: 40,
  actionDiceAllowed: true
};

test("RAW pp.61,88: action dice add to the cap, and Triumph is tested on the boosted result", () => {
  assert.equal(resolveSkillResult(71, 17, { cap: 60, actionDieBonus: 4 }).total, 64);
  assert.equal(resolveSkillResult(74, 17, { cap: 60, actionDieBonus: 15 }).total, 75);
  assert.equal(resolveSkillResult(75, 17, { cap: 60, actionDieBonus: 4 }).total, 79);
  const plan = actionDieBoostPlan(system(), check),
    result = actionDieBoostResult(check, plan, [3]);
  assert.equal(plan.formula, "1d6x>=5");
  assert.equal(result.added, 5);
  assert.equal(result.effectiveTotal, 45);
  assert.equal(result.boostSpent, 1);
});

test("RAW p.29: all eligible doubled-die cores apply to their own contexts and never stack past two dice", () => {
  for (const [core, context, options] of [
    ["soldier", { checkKind: "attack" }, {}],
    ["intruder", { checkKind: "skill", ability: "dex" }, {}],
    ["sleuth", { checkKind: "skill", ability: "wis" }, {}],
    ["snoop", { checkKind: "skill", ability: "int" }, {}],
    ["wheelman", { checkKind: "skill", checkId: "maneuver" }, {}],
    ["wheelman", { checkKind: "skill", skillKey: "mechanics", checkId: "repair" }, {}],
    ["brawler", { checkKind: "damage", unarmed: true }, {}],
    ["brawler", { checkKind: "damage", improvised: true }, {}],
    ["counterterrorist", { checkKind: "save" }, { openingRound: true }]
  ]) {
    const plan = actionDieBoostPlan(system([core]), { ...check, ...context }, options);
    assert.equal(plan.rolls, 2, core);
  }
  assert.equal(
    actionDieBoostPlan(
      system(["soldier", "counterterrorist"]),
      { ...check, checkKind: "attack" },
      { openingRound: true }
    ).rolls,
    2
  );
  assert.equal(actionDieBoostPlan(system(["intruder"]), check).rolls, 1);
  assert.equal(actionDieBoostPlan(system(["counterterrorist"]), check).rolls, 1);
  assert.equal(actionDieBoostPlan(system(["brawler"]), { ...check, checkKind: "damage" }).rolls, 1);
});

test("damage may consume only one action die even when a core rolls two; fixed/resolved results stay blocked and ordinary checks can overdraw", () => {
  const damage = { ...check, checkKind: "damage", unarmed: true };
  assert.equal(actionDieBoostPlan(system(["brawler"]), damage, { count: 1 }).rolls, 2);
  assert.equal(actionDieBoostPlan(system(), damage, { count: 2 }).blocked, true);
  assert.equal(actionDieBoostPlan(system(), { ...damage, boostSpent: 1 }).blocked, true);
  for (const patch of [{ actionDiceAllowed: false }, { resolved: true }])
    assert.equal(actionDieBoostPlan(system(), { ...check, ...patch }).blocked, true);
  assert.equal(actionDieBoostPlan(system(), check, { count: 6 }).blocked, false);
  assert.equal(actionDieBoostPlan(system(), check, { count: 1.5 }).blocked, true);
});

test("Calculating replaces one lowest raw action-die result before per-die modifiers", () => {
  const plan = actionDieBoostPlan(
    system(["soldier", "schemer"]),
    { ...check, checkKind: "attack" },
    { calculating: true }
  );
  const result = actionDieBoostResult(check, plan, [2, 6]);
  assert.equal(result.added, 14);
  assert.equal(result.replaced, true);
  const high = actionDieBoostResult(check, plan, [5, 6]);
  assert.equal(high.replaced, false);
  assert.equal(high.added, 15);
});

test("Well Rounded raises the cap per boost transaction, up to sixty", () => {
  const sys = system();
  sys.activeFeatNames = ["Well Rounded"];
  const original = { ...check, cap: 20, rawTotal: 27 };
  const plan = actionDieBoostPlan(sys, original);
  const first = actionDieBoostResult(original, plan, [2]);
  assert.equal(first.boostCap, 30);
  assert.equal(first.effectiveTotal, 31);
  const next = actionDieBoostResult({ ...original, ...first }, plan, [1]);
  assert.equal(next.boostCap, 40);
  assert.equal(next.effectiveTotal, 34);
  assert.equal(actionDieBoostResult({ ...original, cap: 60 }, plan, [1]).boostCap, 60);
});

globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.test";
    this.isOwner = true;
    this.system = system();
  }
  async update(data) {
    this.system.actionDice.value = data["system.actionDice.value"];
  }
};
globalThis.game = { i18n: { localize: s => s, format: s => s } };
globalThis.ChatMessage = { getSpeaker: () => ({}) };
globalThis.ui = { notifications: { warn: () => null } };
let rollResults = [3];
globalThis.Roll = class {
  constructor(formula) {
    this.formula = formula;
    this.dice = rollResults.map(total => ({ total }));
  }
  async evaluate() {
    return this;
  }
  async toMessage() {
    return {};
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
function message(patch = {}) {
  return {
    flags: { spycraft2: { ...check, actorUuid: "Actor.test", baseFlavor: "Analysis", ...patch } },
    async update(data) {
      this.flags.spycraft2 = data["flags.spycraft2"];
      this.flavor = data.flavor;
    }
  };
}

test("document boost spends dice, updates the effective result and retains the original total", async () => {
  const actor = new SpycraftActor(),
    msg = message();
  const result = await actor.boostCheck(msg, { count: 1 });
  assert.equal(actor.system.actionDice.value, 4);
  assert.equal(result.effectiveTotal, 45);
  assert.equal(msg.flags.spycraft2.rawTotal, 43);
  assert.equal(msg.flags.spycraft2.boostTotal, 5);
  assert.ok(msg.flavor.includes("Effective result: 45"));
});

test("failed message update refunds the action die; queued double-clicks cannot overspend", async () => {
  const actor = new SpycraftActor(),
    bad = message();
  bad.update = async () => {
    throw new Error("test failure");
  };
  await assert.rejects(actor.boostCheck(bad, { count: 1 }), /test failure/);
  assert.equal(actor.system.actionDice.value, 5);
  actor.system.actionDice.value = 1;
  const msg = message();
  const results = await Promise.all([actor.boostCheck(msg, { count: 1 }), actor.boostCheck(msg, { count: 1 })]);
  assert.equal(actor.system.actionDice.value, 0);
  assert.equal(results.filter(Boolean).length, 1);
});

test("the boost dialog holds nothing: another spend on the character goes ahead while it is open", async () => {
  const { registerActorPrompts } = await import("../module/documents/actor/prompts.mjs");
  const { queueResources } = await import("../module/services/transactions.mjs");
  const boostDialog = (await import("../module/documents/actor/prompts.mjs")).registeredActorPrompt(
    "outcomes.boostCheck"
  );
  const priorFoundry = globalThis.foundry;
  globalThis.foundry ??= { utils: { escapeHTML } };
  const actor = new SpycraftActor(),
    msg = message();
  let other = null;
  registerActorPrompts({
    "outcomes.boostCheck": async () => {
      // Under the old order the character's queue was held here, so this spend waited for the dialog to close.
      other = await Promise.race([
        queueResources([actor], async () => "other spend"),
        new Promise(resolve => setTimeout(() => resolve("blocked"), 200))
      ]);
      return { count: 1 };
    }
  });
  try {
    const result = await actor.boostCheck(msg);
    assert.equal(other, "other spend");
    assert.equal(result.effectiveTotal, 45);
  } finally {
    globalThis.foundry = priorFoundry;
    // Put the real dialog back for the tests after this one.
    registerActorPrompts({ "outcomes.boostCheck": boostDialog });
  }
});

test("a Shaken grade that changes while the boost dialog is open stops the boost before anything is paid", async () => {
  const { registerActorPrompts, registeredActorPrompt } = await import("../module/documents/actor/prompts.mjs");
  const boostDialog = registeredActorPrompt("outcomes.boostCheck"),
    priorFoundry = globalThis.foundry;
  globalThis.foundry ??= { utils: { escapeHTML } };
  const actor = new SpycraftActor(),
    msg = message();
  registerActorPrompts({
    "outcomes.boostCheck": async () => {
      // The dialog was drawn with no surcharge; the character becomes Shaken II before it is sent.
      actor.system.shakenState = { sourceKind: "effects", grade: 2 };
      return { count: 1 };
    }
  });
  try {
    await assert.rejects(actor.boostCheck(msg), /Shaken grade changed/);
    assert.equal(actor.system.actionDice.value, 5);
    assert.equal(msg.flags.spycraft2.boostTotal, undefined);
  } finally {
    globalThis.foundry = priorFoundry;
    registerActorPrompts({ "outcomes.boostCheck": boostDialog });
  }
});

test("RAW p.62: opponents decide error activation before boosting; activated critical failures cannot be boosted", () => {
  const error = { ...check, naturalDie: 1, error: 1 };
  assert.equal(actionDieBoostPlan(system(), error).blocked, true);
  assert.equal(actionDieBoostPlan(system(), error, { errorDeclined: true }).blocked, false);
  assert.equal(
    actionDieBoostPlan(system(), { ...error, criticalFailure: true }, { errorDeclined: true }).blocked,
    true
  );
});

test("RAW p.39: Generous rolls one donor die with donor modifiers, requires a perceived teammate, and is limited once per result", () => {
  const donor = {
    coreClassIds: ["pointman", "soldier", "schemer"],
    abilities: { int: { mod: 5 } },
    activeFeatNames: ["Well Rounded"],
    actionDice: { value: 3, die: 8, explodeAt: 7, bonus: 2 }
  };
  const check = {
    checkKind: "attack",
    rawTotal: 12,
    effectiveTotal: 12,
    naturalDie: 10,
    cap: null,
    actionDiceAllowed: true
  };
  const options = { teammate: true, perceivedAtRoll: true, calculating: true };
  const plan = generousBoostPlan(donor, check, options);
  assert.equal(plan.rolls, 1);
  assert.equal(plan.die, 8);
  assert.equal(plan.formula, "1d8x>=7");
  assert.equal(plan.wellRounded, false);
  const result = actionDieBoostResult(check, plan, [2]);
  assert.equal(result.added, 7);
  assert.equal(result.effectiveTotal, 19);
  for (const patch of [{ teammate: false }, { perceivedAtRoll: false }, { sameActor: true }])
    assert.equal(generousBoostPlan(donor, check, { ...options, ...patch }).blocked, true);
  for (const patch of [{ generousBoost: {} }, { actionDiceAllowed: false }, { resolved: true }])
    assert.equal(generousBoostPlan(donor, { ...check, ...patch }, options).blocked, true);
  assert.equal(generousBoostPlan({ ...donor, coreClassIds: [] }, check, options).blocked, true);
});

test("Generous charges only the donor, cannot be repeated by another Pointman, and refunds failed message updates", async () => {
  const target = new SpycraftActor(),
    donor = new SpycraftActor();
  target.uuid = "Actor.target";
  donor.uuid = "Actor.donor";
  target.type = donor.type = "agent";
  target.system = { actionDice: { value: 4, die: 4 } };
  donor.system = { coreClassIds: ["pointman"], actionDice: { value: 3, die: 8, bonus: 2 } };
  const check = {
    actorUuid: target.uuid,
    checkKind: "skill",
    rawTotal: 12,
    effectiveTotal: 12,
    naturalDie: 10,
    cap: 20,
    actionDiceAllowed: true,
    wellRoundedBoosts: 0
  };
  const msg = {
    flags: { spycraft2: check },
    async update(data) {
      this.flags.spycraft2 = data["flags.spycraft2"];
    }
  };
  const options = { donor, teammate: true, perceivedAtRoll: true };
  await target.boostWithGenerous(msg, options);
  assert.equal(donor.system.actionDice.value, 2);
  assert.equal(target.system.actionDice.value, 4);
  assert.equal(msg.flags.spycraft2.generousBoost.donorUuid, donor.uuid);
  assert.equal(msg.flags.spycraft2.wellRoundedBoosts, 0);
  await target.boostWithGenerous(msg, options);
  assert.equal(donor.system.actionDice.value, 2);
  const bad = {
    flags: { spycraft2: check },
    async update() {
      throw Error("message rejected");
    }
  };
  await assert.rejects(target.boostWithGenerous(bad, options), /message rejected/);
  assert.equal(donor.system.actionDice.value, 2);
});

test("RAW p.41: Improved Fortune uses distinct sources, both milestones and the combined three-die team cap", () => {
  const ally = (id, level) => ({ id, name: id, level });
  assert.equal(improvedFortuneBonus(9, []).value, 0);
  assert.equal(improvedFortuneBonus(10, []).value, 1);
  assert.equal(improvedFortuneBonus(20, []).value, 2);
  assert.equal(improvedFortuneBonus(10, [ally("a", 20)]).value, 3);
  assert.equal(improvedFortuneBonus(20, [ally("a", 20), ally("b", 10)]).value, 3);
  assert.equal(improvedFortuneBonus(0, [ally("a", 10), ally("a", 20)]).value, 1);
  assert.equal(improvedFortuneBonus(0, [ally("a", 9)]).value, 0);
});
test("Improved Fortune sources require a real Pointman class item and Pointman levels, rather than total career level or claimed name", () => {
  const actor = {
    type: "agent",
    items: [{ type: "class", system: { identifier: "pointman" } }],
    system: {
      progression: [
        ...Array.from({ length: 10 }, () => ({ classId: "pointman" })),
        ...Array.from({ length: 10 }, () => ({ classId: "soldier" }))
      ]
    }
  };
  assert.equal(pointmanLevel(actor), 10);
  assert.equal(pointmanLevel({ ...actor, items: [] }), 0);
  assert.equal(pointmanLevel({ ...actor, type: "npc" }), 0);
  assert.equal(pointmanLevel(null), 0);
});

test("generic INT/WIS and opening-round core benefits include active Knowledge; passive Knowledge cannot spend dice", () => {
  const k = { ...check, checkKind: "knowledge" };
  assert.equal(actionDieBoostPlan(system(["snoop"]), k).rolls, 2);
  assert.equal(actionDieBoostPlan(system(["counterterrorist"]), k, { openingRound: true }).rolls, 2);
  assert.equal(actionDieBoostPlan(system(["snoop", "counterterrorist"]), k, { openingRound: true }).rolls, 2);
  assert.equal(actionDieBoostPlan(system(["snoop"]), { ...k, actionDiceAllowed: false }).blocked, true);
  assert.equal(actionDieBoostPlan(system(["wheelman"]), { ...k, skillKey: "mechanics", checkId: "repair" }).rolls, 1);
});

test("Calculating includes explicitly typed ability checks and Generous uses the donor core without inventing doubled ability dice", () => {
  const ability = { ...check, checkKind: "ability", ability: "wis", cap: null },
    sys = system(["schemer"]),
    plan = actionDieBoostPlan(sys, ability, { count: 2, calculating: true });
  assert.equal(plan.calculating, true);
  assert.equal(plan.rolls, 2);
  const result = actionDieBoostResult(ability, plan, [1, 3]);
  assert.equal(result.added, 11);
  assert.equal(result.replaced, true);
  assert.equal(result.effectiveTotal, 54);
  assert.equal(actionDieBoostPlan(system(), ability, { calculating: true }).calculating, false);
  assert.equal(actionDieBoostPlan(sys, ability, { calculating: false }).calculating, false);
  const donor = generousBoostPlan(system(["pointman", "schemer"]), ability, {
    teammate: true,
    perceivedAtRoll: true,
    calculating: true
  });
  assert.equal(donor.calculating, true);
  assert.equal(donor.rolls, 1);
  assert.equal(actionDieBoostResult(ability, donor, [1]).added, 6);
});

test("a roller marks a result done without closing it; only the GC narrates and reopens it", async () => {
  const actor = new SpycraftActor(),
    msg = message();
  msg.isAuthor = true;
  msg.id = "narrated";
  msg.uuid = "ChatMessage.narrated";
  // Writes go by dotted path, as Foundry applies them.
  msg.update = async function (data) {
    for (const [path, value] of Object.entries(data)) {
      if (path === "flavor") this.flavor = value;
      else if (path === "flags.spycraft2") this.flags.spycraft2 = value;
      else this.flags.spycraft2[path.replace("flags.spycraft2.", "")] = value;
    }
  };
  const priorUser = game.user;
  game.user = { isGM: false };
  try {
    const { markedHappy, postedKeys } = await import("../module/rules/narration.mjs");
    // What the card held when it was posted (rolls.mjs records this).
    msg.flags.spycraft2.postedKeys = postedKeys(msg.flags.spycraft2);
    assert.equal(await actor.markCheckHappy(msg), true);
    assert.equal(markedHappy(msg.flags.spycraft2), true);
    assert.equal(msg.flags.spycraft2.resolved, undefined);
    // Still open to action dice once marked done; the boost takes the mark away.
    await actor.boostCheck(msg, { count: 1 });
    assert.equal(msg.flags.spycraft2.boostTotal, 5);
    assert.equal(markedHappy(msg.flags.spycraft2), false);
    assert.equal(await actor.markCheckHappy(msg), true);
    assert.equal(await actor.markCheckHappy(msg, false), true);
    assert.equal(msg.flags.spycraft2.happy, null);
    // A player cannot reopen a narrated result.
    msg.flags.spycraft2.resolved = true;
    msg.flags.spycraft2.narrated = true;
    assert.equal(await actor.reopenCheck(msg), false);
    assert.equal(msg.flags.spycraft2.resolved, true);
    assert.equal(await actor.markCheckHappy(msg), false);
    game.user = { isGM: true };
    // A result something was settled from stays narrated.
    msg.flags.spycraft2.betterLuckRefunded = true;
    assert.equal(await actor.reopenCheck(msg), false);
    delete msg.flags.spycraft2.betterLuckRefunded;
    msg.flags.spycraft2.damageApplicationStarted = true;
    assert.equal(await actor.reopenCheck(msg), false);
    delete msg.flags.spycraft2.damageApplicationStarted;
    // So does one a rule wrote something on after it was posted, whatever the rule calls it.
    msg.flags.spycraft2.unnerving = { grade: 1 };
    assert.equal(await actor.reopenCheck(msg), false);
    delete msg.flags.spycraft2.unnerving;
    // The boost spent on it before narration leaves it reopenable.
    assert.equal(await actor.reopenCheck(msg), true);
    assert.equal(msg.flags.spycraft2.resolved, false);
    assert.equal(msg.flags.spycraft2.narrated, false);
    assert.equal(msg.flags.spycraft2.happy, null);
    // Closing it any other way leaves it unmarked; narrating again marks it narrated once more.
    await actor.finishCheck(msg);
    assert.equal(msg.flags.spycraft2.resolved, true);
    assert.equal(msg.flags.spycraft2.narrated, false);
    msg.flags.spycraft2.resolved = false;
    await actor.finishCheck(msg, { narrate: true });
    assert.equal(msg.flags.spycraft2.resolved, true);
    assert.equal(msg.flags.spycraft2.narrated, true);
    // What Narrate itself writes does not count as settled: the card it closed can be reopened.
    assert.equal(await actor.reopenCheck(msg), true);
    assert.equal(msg.flags.spycraft2.resolved, false);
    // Another card that refers to this one keeps it narrated.
    await actor.finishCheck(msg, { narrate: true });
    const priorMessages = game.messages;
    game.messages = new Map([["other", { id: "other", flags: { spycraft2: { opposed: { messageUuid: msg.uuid } } } }]]);
    try {
      assert.equal(await actor.reopenCheck(msg), false);
    } finally {
      game.messages = priorMessages;
    }
    // A replaced result is not reopened.
    msg.flags.spycraft2.superseded = true;
    assert.equal(await actor.reopenCheck(msg), false);
    assert.equal(msg.flags.spycraft2.resolved, true);
  } finally {
    game.user = priorUser;
  }
});

test("a player's spend on their own secret roll is made by the GC's client, after any error decision", async () => {
  const { applySecretBoosts } = await import("../module/apps/secret-boosts.mjs");
  const actor = new SpycraftActor(),
    msg = message();
  actor.type = "agent";
  actor.testUserPermission = user => user.id === "player" || user.isGM;
  msg.blind = true;
  msg.isAuthor = true;
  msg.id = "secret";
  msg.author = { id: "player" };
  // Writes go by dotted path, as Foundry applies them, including a key taken away.
  msg.update = async function (data) {
    for (const [path, value] of Object.entries(data)) {
      if (path === "flavor") this.flavor = value;
      else if (path === "flags.spycraft2") this.flags.spycraft2 = value;
      else {
        const keys = path.replace("flags.spycraft2.", "").split(".");
        let at = this.flags.spycraft2;
        for (const key of keys.slice(0, -1)) at = at[key] ??= {};
        const last = keys.at(-1);
        if (last.startsWith("-=")) delete at[last.slice(2)];
        else at[last] = value;
      }
    }
  };
  globalThis.fromUuidSync = () => actor;
  const whispers = [];
  globalThis.ChatMessage.create = async data => whispers.push(data);
  const priorUser = game.user,
    priorUsers = game.users;
  const player = { id: "player", isGM: false },
    gc = { id: "gc", isGM: true };
  try {
    // The player's press only leaves a request: nothing is spent or rolled on their side.
    game.user = player;
    const asked = await actor.boostCheck(msg, { count: 1 });
    assert.ok(asked.requested);
    assert.equal(actor.system.actionDice.value, 5);
    assert.equal(msg.flags.spycraft2.boostTotal ?? 0, 0);
    // The done mark works on a secret card too.
    assert.equal(await actor.markCheckHappy(msg), true);
    // The lead GC's client makes it.
    game.user = gc;
    game.users = { activeGM: gc, get: id => ({ player, gc, stranger: { id: "stranger", isGM: false } })[id] };
    assert.equal(await applySecretBoosts(msg), 1);
    assert.equal(actor.system.actionDice.value, 4);
    assert.equal(msg.flags.spycraft2.boostTotal, 5);
    assert.deepEqual(msg.flags.spycraft2.secretBoostRequests, {});

    // An error decision still comes first (p.62): the player's press looks the same, and the spend waits.
    const erred = message({ naturalDie: 1, error: 1, boostSpent: 0, rawTotal: 5, effectiveTotal: 5 });
    Object.assign(erred, { blind: true, isAuthor: true, id: "erred", author: { id: "player" }, update: msg.update });
    game.user = player;
    assert.ok((await actor.boostCheck(erred, { count: 1 })).requested);
    game.user = gc;
    assert.equal(await applySecretBoosts(erred), 0);
    assert.equal(actor.system.actionDice.value, 4);
    // Once the opponents decline, it is made.
    erred.flags.spycraft2.errorActivationDeclined = true;
    assert.equal(await applySecretBoosts(erred), 1);
    assert.equal(actor.system.actionDice.value, 3);

    // A card narrated before the spend could be made takes nothing, and the roller is told so.
    const closed = message();
    Object.assign(closed, { blind: true, isAuthor: true, id: "closed", author: { id: "player" }, update: msg.update });
    game.user = player;
    assert.ok((await actor.boostCheck(closed, { count: 1 })).requested);
    closed.flags.spycraft2.resolved = true;
    game.user = gc;
    assert.equal(await applySecretBoosts(closed), 0);
    assert.equal(actor.system.actionDice.value, 3);
    assert.deepEqual(closed.flags.spycraft2.secretBoostRequests, {});
    assert.deepEqual(whispers.at(-1).whisper, ["player"]);
    assert.doesNotMatch(whispers.at(-1).content, /error|miss|total/i);

    // The roller's dialog is built from the card as they may see it: a critical failure the GC has activated does
    // not change what it offers.
    {
      const { registerActorPrompts } = await import("../module/documents/actor/prompts.mjs");
      const seen = [];
      globalThis.foundry ??= { utils: { escapeHTML } };
      registerActorPrompts({
        "outcomes.boostCheck": (_actor, args) => {
          seen.push(args);
          return null;
        }
      });
      game.user = player;
      const failed = message({ criticalFailure: true, successConfirmed: false });
      Object.assign(failed, { blind: true, isAuthor: true, id: "failed", author: { id: "player" } });
      await actor.boostCheck(failed);
      const plain = message();
      Object.assign(plain, { blind: true, isAuthor: true, id: "plain", author: { id: "player" } });
      await actor.boostCheck(plain);
      assert.equal(seen[0].check.criticalFailure, false);
      assert.equal(seen[0].check.successConfirmed, null);
      assert.deepEqual(seen[0].pools, seen[1].pools);
      // On an open card during the error decision the dialog is the same judged-later one: it checks only the dice
      // held, less those already waiting, so the press is never refused for the error it waits on.
      const pending = message({
        naturalDie: 1,
        error: 1,
        boostSpent: 0,
        secretBoostRequests: { w: { input: { count: 2 }, userId: "player", at: 1 } }
      });
      Object.assign(pending, { isAuthor: true, id: "pending", author: { id: "player" } });
      await actor.boostCheck(pending);
      const asked = seen.at(-1);
      assert.equal(asked.secret, true);
      const { waitingBoostRefusal } = await import("../module/apps/actor-prompts/outcomes.mjs");
      const held = actor.system.actionDice.value;
      assert.equal(waitingBoostRefusal(actor, pending, { count: held - 2 }), null);
      assert.equal(waitingBoostRefusal(actor, pending, { count: held - 1 }), null);
      game.user = gc;
    }
    // A request is run with the GC's authority, so one written by hand is checked: a secret card, its own roller
    // (owning the character), and only the dialog's own choices.
    game.user = gc;
    const before = actor.system.actionDice.value;
    const { shakenRules } = await import("../module/rules/shaken.mjs");
    const shaken = JSON.stringify(shakenRules(actor.actionDiceFundingSystem));
    const crafted = (patch, request) => {
      const card = message();
      Object.assign(card, { blind: true, id: "crafted", author: { id: "player" }, update: msg.update }, patch);
      card.flags.spycraft2.secretBoostRequests = {
        r: { input: { count: 1 }, userId: "player", at: 1, shaken, ...request }
      };
      return card;
    };
    for (const card of [
      crafted({}, { userId: "stranger" }),
      crafted({ author: { id: "stranger" } }, { userId: "stranger" }),
      // A pool is looked up on the card's own character only: one it does not have funds nothing.
      crafted({}, { input: { count: 1, bonusPoolId: "teammates-pool" } }),
      crafted({}, { input: { count: 1, surchargeBonusPoolId: "teammates-pool" } }),
      crafted({}, { input: { count: 1, "surchargePart__pool_teammates-pool": 1 } }),
      // A Shaken surcharge other than the one the roller saw is never paid silently.
      crafted({}, { shaken: JSON.stringify({ ...JSON.parse(shaken), surcharge: 1 }) }),
      crafted({}, { shaken: undefined })
    ]) {
      assert.equal(await applySecretBoosts(card), 0);
      assert.deepEqual(card.flags.spycraft2.secretBoostRequests, {});
    }
    assert.equal(actor.system.actionDice.value, before);
    const { secretBoostInput } = await import("../module/rules/narration.mjs");
    assert.deepEqual(secretBoostInput({ count: "2", bonusPoolId: "p", errorDeclined: true, donorUuid: "Actor.x" }), {
      count: 2,
      bonusPoolId: "p"
    });
    // A player's boost on a miss settled against a hidden Defense is over (p.61), and so is a secret one.
    const missed = crafted({});
    Object.assign(missed.flags.spycraft2, {
      checkKind: "attack",
      attackResolution: { defenseHidden: true, hit: false }
    });
    assert.equal(await applySecretBoosts(missed), 0);
    assert.equal(actor.system.actionDice.value, before);
    assert.deepEqual(whispers.at(-1).whisper, ["player"]);

    // Several requests are made once each, even though each one taken off the card fires the update hooks again.
    const queued = crafted({});
    queued.flags.spycraft2.secretBoostRequests = {
      a: { input: { count: 1 }, userId: "player", at: 1, shaken },
      b: { input: { count: 1 }, userId: "player", at: 2, shaken }
    };
    const plain = queued.update;
    queued.update = async function (data) {
      await plain.call(this, data);
      void applySecretBoosts(this);
    };
    const start = actor.system.actionDice.value;
    await applySecretBoosts(queued);
    await new Promise(resolve => setTimeout(resolve, 0));
    await applySecretBoosts(queued);
    assert.equal(actor.system.actionDice.value, start - 2);
    assert.deepEqual(queued.flags.spycraft2.secretBoostRequests, {});

    // A spend that breaks part way may already have paid: the roller is not told that nothing was spent.
    const broken = crafted({});
    const boostCheck = actor.boostCheck;
    actor.boostCheck = async () => {
      throw new Error("later write failed");
    };
    try {
      assert.equal(await applySecretBoosts(broken), 0);
    } finally {
      actor.boostCheck = boostCheck;
    }
    assert.deepEqual(whispers.at(-1).whisper, ["player"]);
    assert.doesNotMatch(whispers.at(-1).content, /No action dice were spent/);

    // On an open card a player's boost pressed during the opponents' error decision (p.62) waits there too, and is
    // made once the GC settles it.
    {
      const open = message({ naturalDie: 1, error: 1, boostSpent: 0, rawTotal: 5, effectiveTotal: 5 });
      Object.assign(open, { isAuthor: true, id: "open-error", author: { id: "player" }, update: msg.update });
      game.user = player;
      const was = actor.system.actionDice.value;
      assert.ok((await actor.boostCheck(open, { count: 1 })).requested);
      game.user = gc;
      assert.equal(await applySecretBoosts(open), 0);
      assert.equal(actor.system.actionDice.value, was);
      open.flags.spycraft2.errorActivationDeclined = true;
      assert.equal(await applySecretBoosts(open), 1);
      assert.equal(actor.system.actionDice.value, was - 1);
      // An error already activated as a critical failure has no decision left to wait on: the spend is not queued.
      const activated = message({ naturalDie: 1, error: 1, boostSpent: 0, criticalFailure: true });
      Object.assign(activated, { isAuthor: true, id: "activated", author: { id: "player" }, update: msg.update });
      game.user = player;
      const answer = await actor.boostCheck(activated, { count: 1 });
      assert.ok(!answer?.requested);
      assert.equal(activated.flags.spycraft2.secretBoostRequests, undefined);
      game.user = gc;
      // The roller can take back a waiting spend, and only their own: nothing is then made.
      const second = message({ naturalDie: 1, error: 1, boostSpent: 0, rawTotal: 5, effectiveTotal: 5 });
      Object.assign(second, { isAuthor: true, id: "second", author: { id: "player" }, update: msg.update });
      game.user = player;
      assert.ok((await actor.boostCheck(second, { count: 1 })).requested);
      second.flags.spycraft2.secretBoostRequests.other = { input: { count: 1 }, userId: "someone", at: 9 };
      assert.equal(await actor.withdrawWaitingBoosts(second), true);
      assert.deepEqual(Object.keys(second.flags.spycraft2.secretBoostRequests), ["other"]);
      assert.equal(await actor.withdrawWaitingBoosts(second), false);
      game.user = gc;
      // Held, not dropped, while an NPC's defense is still open.
      const defended = crafted({});
      defended.flags.spycraft2.npcDefensePending = true;
      assert.equal(await applySecretBoosts(defended), 0);
      assert.equal(Object.keys(defended.flags.spycraft2.secretBoostRequests).length, 1);
    }
    // Only an agent's spend is made this way: a request on another kind of character funds nothing.
    {
      const type = actor.type;
      actor.type = "npc";
      try {
        const npcCard = crafted({});
        assert.equal(await applySecretBoosts(npcCard), 0);
        assert.deepEqual(npcCard.flags.spycraft2.secretBoostRequests, {});
      } finally {
        actor.type = type;
      }
    }

    // Only the lead GC's client makes spends.
    game.user = player;
    const other = message();
    Object.assign(other, { blind: true, isAuthor: true, id: "other", author: { id: "player" }, update: msg.update });
    await actor.boostCheck(other, { count: 1 });
    assert.equal(await applySecretBoosts(other), 0);
    assert.equal(Object.keys(other.flags.spycraft2.secretBoostRequests).length, 1);
  } finally {
    game.user = priorUser;
    game.users = priorUsers;
    delete globalThis.ChatMessage.create;
  }
});

test("open skill checks close by themselves when the character rolls again or their turn ends, and can be reopened", async () => {
  const { closeOpenRolls, turnEnded } = await import("../module/apps/auto-close.mjs");
  const { postedKeys } = await import("../module/rules/narration.mjs");
  const actor = new SpycraftActor();
  const card = (id, patch = {}) => {
    // A total under the cap: no Triumph to confirm.
    const msg = message({ checkKind: "skill", rawTotal: 25, ...patch });
    msg.id = id;
    msg.uuid = `ChatMessage.${id}`;
    msg.flags.spycraft2.postedKeys = postedKeys(msg.flags.spycraft2);
    msg.update = async function (data) {
      for (const [path, value] of Object.entries(data)) {
        if (path === "flavor") this.flavor = value;
        else this.flags.spycraft2[path.replace("flags.spycraft2.", "")] = value;
      }
      return this;
    };
    return msg;
  };
  const plain = card("plain"),
    ordered = card("ordered", { spendUpTo: 2 }),
    asked = card("asked", { secretBoostRequests: { a: { input: { count: 1 }, userId: "player" } } }),
    other = card("other", { actorUuid: "Actor.other" }),
    fresh = card("fresh");
  const prior = { user: game.user, users: game.users, messages: game.messages, from: globalThis.fromUuidSync };
  const gc = { id: "gc", isGM: true };
  globalThis.fromUuidSync = () => actor;
  game.messages = [plain, ordered, asked, other, fresh];
  try {
    // Only the lead GC's client closes anything.
    game.user = { id: "player", isGM: false };
    game.users = { activeGM: gc };
    assert.equal(await closeOpenRolls({ actorUuid: "Actor.test", except: fresh, reason: "newRoll" }), 0);
    game.user = gc;
    assert.equal(await closeOpenRolls({ actorUuid: "Actor.test", except: fresh, reason: "newRoll" }), 1);
    // The card that asks nothing is narrated, unmarked by its roller, and says why it closed.
    assert.equal(plain.flags.spycraft2.resolved, true);
    assert.equal(plain.flags.spycraft2.narrated, true);
    assert.equal(plain.flags.spycraft2.closedBy, "newRoll");
    // A waiting order or spend, another character's card and the new roll itself stay open.
    for (const open of [ordered, asked, other, fresh]) assert.notEqual(open.flags.spycraft2.resolved, true);
    // Its roller can ask for it back; the GC may leave it closed, which takes the request off.
    plain.isAuthor = true;
    game.user = { id: "player", isGM: false };
    assert.equal(await actor.askReopen(plain), true);
    assert.equal(plain.flags.spycraft2.reopenRequest.userId, "player");
    assert.equal(await actor.askReopen(plain), false);
    assert.equal(await actor.declineReopen(plain), false);
    assert.equal(await actor.askReopen({ ...ordered, isAuthor: true }), false, "an open card has nothing to reopen");
    game.user = gc;
    assert.equal(await actor.declineReopen(plain), true);
    assert.equal(plain.flags.spycraft2.reopenRequest, null);
    assert.equal(plain.flags.spycraft2.resolved, true);
    game.user = { id: "player", isGM: false };
    assert.equal(await actor.askReopen(plain), true);
    game.user = gc;
    // The GC can open it again, and the reason and the request go with it.
    assert.equal(await actor.reopenCheck(plain), true);
    assert.equal(plain.flags.spycraft2.reopenRequest, null);
    assert.equal(plain.flags.spycraft2.resolved, false);
    assert.equal(plain.flags.spycraft2.closedBy, null);
    // A roll posted while a close is still waiting its turn is not swept up by it.
    const first = closeOpenRolls({ actorUuid: "Actor.test", except: fresh, reason: "newRoll" });
    const later = card("later");
    game.messages.push(later);
    assert.equal(await first, 0);
    assert.notEqual(later.flags.spycraft2.resolved, true);
    // The end of the character's turn closes the rest that ask nothing; the card the GC reopened stays open.
    assert.equal(await closeOpenRolls({ actorUuid: "Actor.test", reason: "turn" }), 2);
    assert.equal(fresh.flags.spycraft2.closedBy, "turn");
    assert.equal(later.flags.spycraft2.closedBy, "turn");
    assert.equal(plain.flags.spycraft2.resolved, false);
    // Whose turn ended: the combatant before the update, and nobody when the turn did not move.
    const combat = {
      started: true,
      round: 1,
      turn: 1,
      previous: { combatantId: "a", round: 1, turn: 0 },
      combatants: new Map([["a", { actor: { uuid: "Actor.test" } }]])
    };
    assert.equal(turnEnded(combat, { turn: 1 }), "Actor.test");
    // Stepping back a turn ends nobody's.
    assert.equal(turnEnded(combat, { turn: 1 }, { spycraft2TurnFrom: { combatantId: "a", round: 1, turn: 2 } }), null);
    // A lone combatant's turn ends when the round advances.
    assert.equal(
      turnEnded(
        { ...combat, round: 2, turn: 0 },
        { round: 2 },
        { spycraft2TurnFrom: { combatantId: "a", round: 1, turn: 0 } }
      ),
      "Actor.test"
    );
    assert.equal(turnEnded(combat, { active: true }), null);
    assert.equal(turnEnded({ ...combat, started: false }, { turn: 1 }), null);
  } finally {
    game.user = prior.user;
    game.users = prior.users;
    game.messages = prior.messages;
    globalThis.fromUuidSync = prior.from;
  }
});

test("an attack closes by itself once damage has been rolled for every hit", async () => {
  const { closeDamagedAttack } = await import("../module/apps/auto-close.mjs");
  const { attackDamageDone } = await import("../module/rules/narration.mjs");
  const base = { checkKind: "attack", actionDiceAllowed: true, actorUuid: "Actor.test", rawTotal: 25, naturalDie: 12 };
  const hit = { ...base, attackResolution: { hit: true, hits: 2 } };
  // Every hit needs its damage card; a miss, a waiting request or a threat still to confirm keeps the card open.
  assert.equal(attackDamageDone(hit, 1), false);
  assert.equal(attackDamageDone(hit, 2), true);
  assert.equal(attackDamageDone({ ...base, attackResolution: { hit: false } }, 1), false);
  assert.equal(attackDamageDone({ ...hit, secretBoostRequests: { a: { input: {} } } }, 2), false);
  assert.equal(attackDamageDone({ ...hit, naturalDie: 20, threat: 20 }, 2), false);
  assert.equal(attackDamageDone({ ...hit, naturalDie: 20, threat: 20, successConfirmed: true }, 2), true);
  assert.equal(attackDamageDone({ ...hit, resolved: true }, 2), false);
  assert.equal(attackDamageDone({ ...hit, checkKind: "skill" }, 2), false);
  const actor = new SpycraftActor();
  const attack = {
    id: "attack",
    uuid: "ChatMessage.attack",
    flags: { spycraft2: { ...hit } },
    async update(data) {
      for (const [path, value] of Object.entries(data)) {
        if (path === "flavor") this.flavor = value;
        else this.flags.spycraft2[path.replace("flags.spycraft2.", "")] = value;
      }
      return this;
    }
  };
  const damage = id => ({ id, flags: { spycraft2: { checkKind: "damage", sourceAttack: { uuid: attack.uuid } } } });
  const prior = { user: game.user, users: game.users, messages: game.messages, from: globalThis.fromUuidSync };
  const gc = { id: "gc", isGM: true };
  globalThis.fromUuidSync = () => actor;
  game.user = gc;
  game.users = { activeGM: gc };
  try {
    const first = damage("d1");
    game.messages = [attack, first];
    assert.equal(await closeDamagedAttack(first), 0);
    assert.notEqual(attack.flags.spycraft2.resolved, true);
    const second = damage("d2");
    game.messages.push(second);
    // A player's client leaves it to the lead GC's.
    game.user = { id: "player", isGM: false };
    assert.equal(await closeDamagedAttack(second), 0);
    game.user = gc;
    assert.equal(await closeDamagedAttack(second), 1);
    assert.equal(attack.flags.spycraft2.resolved, true);
    assert.equal(attack.flags.spycraft2.narrated, true);
    assert.equal(attack.flags.spycraft2.closedBy, "damage");
  } finally {
    game.user = prior.user;
    game.users = prior.users;
    game.messages = prior.messages;
    globalThis.fromUuidSync = prior.from;
  }
});
