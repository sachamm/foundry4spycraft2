// These fixtures supply required gear unless a case explicitly overrides gearStatus; absence/kit boundaries are tested in test-skill-gear.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import {
  masterPlanGainPlan,
  masterPlanPool,
  unrestrictedBonusPoolStatus,
  unrestrictedBonusPoolForCheck,
  difficultSkillBonusPlan,
  checkBonusPool,
  bonusPoolForCheck,
  checkBonusBoostPlan,
  hardKnocksGainPlan
} from "../module/rules/bonus-pools.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { actionDieBoostPlan } from "../module/rules/action-dice.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
const base = () => ({
  level: 9,
  classLevels: { stuntman: 8 },
  activeFeatNames: [],
  coreClassIds: [],
  abilities: { int: { mod: 4 } },
  actionDice: { value: 0, die: 6, explodeAt: 6, bonus: 2 },
  actionDieAwards: { m: { count: 2 } },
  xp: 10,
  bonusActionDice: {},
  resourceUses: {},
  usagePeriods: { scene: "one", session: "s", mission: "m" },
  skillTotals: {
    athletics: {
      name: "Athletics",
      ability: "str",
      ranks: 4,
      cap: 30,
      threat: 20,
      totals: [
        { ability: "str", total: 5 },
        { ability: "con", total: 4 }
      ],
      bonusEntries: []
    },
    acrobatics: {
      name: "Acrobatics",
      ability: "dex",
      ranks: 4,
      cap: 30,
      threat: 20,
      totals: [{ ability: "dex", total: 5 }],
      bonusEntries: []
    },
    blend: {
      name: "Blend",
      ability: "dex",
      ranks: 4,
      cap: 30,
      threat: 20,
      totals: [
        { ability: "dex", total: 5 },
        { ability: "cha", total: 4 }
      ],
      bonusEntries: []
    }
  },
  limitedUses: [
    {
      id: "iKnowWhatDoing",
      name: "I Know What I’m Doing",
      limit: 1,
      period: "scene",
      cost: 0,
      workflow: "difficultSkillBonus"
    },
    {
      id: "perfect",
      name: "Perfect",
      limit: 3,
      period: "session",
      cost: 0,
      workflow: "reroll",
      mastery: "Perfect Skill Mastery"
    }
  ]
});
const result = { method: "roll", ability: "str" };
test("RAW p.81 requires Stuntman 8, a rolled STR/DEX skill and DC strictly more than Career Level +20", () => {
  const s = base();
  assert.equal(difficultSkillBonusPlan(s, result, { dc: 30 }).die, 10);
  assert.throws(() => difficultSkillBonusPlan(s, result, { dc: 29 }), /more than 20/);
  for (const ability of ["int", "wis", "con", "cha"])
    assert.throws(() => difficultSkillBonusPlan(s, { ...result, ability }, { dc: 30 }), /Strength/);
  for (const method of ["take10", "take20"])
    assert.throws(() => difficultSkillBonusPlan(s, { ...result, method }, { dc: 30 }), /rolled/);
  s.classLevels.stuntman = 7;
  assert.throws(() => difficultSkillBonusPlan(s, result, { dc: 30 }), /level 8/);
});
function linked(s = base()) {
  const gain = difficultSkillBonusPlan(s, result, { dc: 30 }),
    msg = {
      id: "check",
      uuid: "ChatMessage.check",
      flags: {
        spycraft2: {
          actorUuid: "Actor.bonus",
          checkKind: "skill",
          checkMethod: "roll",
          skillKey: "athletics",
          ability: "str",
          rawTotal: 10,
          effectiveTotal: 10,
          naturalDie: 5,
          error: 1,
          threat: 20,
          cap: 30,
          boostTotal: 0,
          boostSpent: 0,
          actionDiceAllowed: true,
          requiredBonusPoolId: "pool"
        }
      }
    };
  s.bonusActionDice.pool = checkBonusPool(s, gain, {
    id: "pool",
    messageUuid: msg.uuid,
    skillKey: "athletics",
    ability: "str"
  });
  return { s, msg };
}
test("restricted pool binds the exact check, skill, attribute and session; cannot fund another check type or a replacement", () => {
  const { s, msg } = linked();
  assert.equal(bonusPoolForCheck(s, "pool", msg).available, 1);
  for (const patch of [
    { checkKind: "attack" },
    { checkKind: "save" },
    { checkKind: "damage" },
    { checkKind: "knowledge" },
    { ability: "dex" },
    { skillKey: "acrobatics" },
    { checkMethod: "take10" },
    { resolved: true },
    { superseded: "other" },
    { criticalFailure: true }
  ])
    assert.equal(
      bonusPoolForCheck(s, "pool", { ...msg, flags: { spycraft2: { ...msg.flags.spycraft2, ...patch } } }).available,
      0
    );
  assert.equal(bonusPoolForCheck(s, "pool", { ...msg, uuid: "ChatMessage.copy" }).available, 0);
  assert.equal(bonusPoolForCheck(s, "pool", msg, { periods: { scene: "two", session: "s" } }).available, 1);
  assert.equal(bonusPoolForCheck(s, "pool", msg, { periods: { scene: "one", session: "next" } }).available, 0);
});
test("Fortune Favors the Bold upgrades the fixed d10 once; core doubling and explosion modifiers use the granted die type", () => {
  const s = base();
  s.activeFeatNames = ["Fortune Favors the Bold"];
  s.coreClassIds = ["intruder"];
  s.actionDice.explodeAt = 5;
  const gain = difficultSkillBonusPlan(s, { ...result, ability: "dex" }, { dc: 30 });
  assert.equal(gain.die, 12);
  const { msg } = linked(s);
  msg.flags.spycraft2.ability = "dex";
  s.bonusActionDice.pool.ability = "dex";
  const p = checkBonusBoostPlan(s, msg, { bonusPoolId: "pool" });
  assert.equal(p.die, 12);
  assert.equal(p.rolls, 2);
  assert.equal(p.count, 1);
  assert.match(p.formula, /1d12x>=11/);
  assert.equal(s.actionDice.value, 0);
});
let periods = { scene: "one", session: "s", mission: "m" },
  messages = [],
  serial = 0,
  natural = 5,
  bonusValue = 4,
  warnings = [],
  failPoolWrite = false,
  failCheckUpdate = false,
  failOriginalPost = false,
  failSupplement = false,
  failDelete = false,
  dialog = null;
const copy = structuredClone;
class Message {
  constructor(data, options = {}) {
    Object.assign(this, copy(data));
    this.id = "m" + ++serial;
    this.uuid = "ChatMessage." + this.id;
    this.blind = data.blind ?? options.rollMode === "blindroll";
    this.deleted = false;
  }
  async update(patch) {
    if (failCheckUpdate && patch["flags.spycraft2"]) {
      failCheckUpdate = false;
      throw Error("check update failed");
    }
    for (const [path, value] of Object.entries(patch)) {
      if (path === "flags.spycraft2") this.flags.spycraft2 = copy(value);
      else if (path.startsWith("flags.spycraft2.")) this.flags.spycraft2[path.slice(16)] = copy(value);
      else this[path] = copy(value);
    }
    return this;
  }
  async delete() {
    if (failDelete) throw Error("delete failed");
    this.deleted = true;
  }
}
globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.bonus";
    this.isOwner = true;
    this.type = "agent";
    this.system = base();
    this.items = new Map();
    this.flags = {};
  }
  async update(data) {
    if (this.failDiceCredit && data["system.actionDice.value"] > this.system.actionDice.value)
      throw Error("credit failed");
    if (failPoolWrite && Object.keys(data).some(k => k.startsWith("system.bonusActionDice.") && !k.includes(".-="))) {
      failPoolWrite = false;
      throw Error("pool write failed");
    }
    for (const [path, value] of Object.entries(data)) {
      const isFlag = path.startsWith("flags.");
      const keys = path.replace(/^(system|flags)\./, "").split(".");
      let target = isFlag ? this.flags : this.system;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete target[key.slice(2)];
      else target[key] = copy(value);
    }
  }
};
globalThis.game = {
  user: { isGM: true },
  settings: {
    get: (_scope, key) => (key === "usagePeriods" ? periods : false),
    set: () => {
      throw Error("Class bonus must never adjust the GC pool.");
    }
  },
  i18n: { localize: s => s, format: s => s }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.foundry = {
  utils: {
    escapeHTML: s => String(s).replaceAll("<", "&lt;").replaceAll(">", "&gt;"),
    randomID: () => `pool${++serial}`
  },
  applications: {
    api: { DialogV2: { input: async options => (dialog ? dialog(options) : null), confirm: async () => true } }
  }
};
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  create: async data => {
    if (data.flags && failOriginalPost) throw Error("original post failed");
    const m = new Message(data);
    messages.push(m);
    return m;
  }
};
globalThis.ui = {
  notifications: {
    warn: s => {
      warnings.push(s);
      return null;
    }
  }
};
globalThis.Roll = class {
  constructor(formula, data = {}) {
    if (formula.includes("1d20")) {
      this.dice = [{ total: natural }];
      this.total = natural + data.total;
    } else {
      const count = (formula.match(/1d/g) ?? []).length;
      this.dice = Array.from({ length: count }, () => ({ total: bonusValue }));
      this.total = count * bonusValue;
    }
  }
  async evaluate() {
    return this;
  }
  async toMessage(data, options) {
    if (options?.create === false) return { ...data, rolls: [this], blind: options.rollMode === "blindroll" };
    if (data.flags && !data.flags.spycraft2?.boostReceipt && failOriginalPost) throw Error("original post failed");
    if ((!data.flags || data.flags.spycraft2?.boostReceipt) && failSupplement) throw Error("supplement failed");
    const m = new Message(data, options);
    messages.push(m);
    return m;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const athletic = cfg.skills.athletics.checks.find(c => c.attributes.includes("str") && c.mode === "Active"),
  options = { check: athletic.id, iKnowWhatDoing: true, difficultyClass: 30 };
function reset() {
  periods = { scene: "one", session: "s", mission: "m" };
  messages = [];
  natural = 5;
  bonusValue = 4;
  warnings = [];
  failPoolWrite = false;
  failCheckUpdate = false;
  failOriginalPost = false;
  failSupplement = false;
  failDelete = false;
  dialog = null;
  game.user.isGM = true;
}
const grant = async (a = new SpycraftActor()) => ({
  a,
  msg: await a.rollSkill("athletics", "str", { gearStatus: "available", ...options })
});
test("document declaration records a compulsory pool without ordinary dice, XP or GC gains and blocks finish until its die is spent", async () => {
  reset();
  const { a, msg } = await grant(),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  assert.equal(a.system.bonusActionDice[id].die, 10);
  assert.equal(a.system.actionDieAwards.m.count, 2);
  assert.equal(a.system.xp, 10);
  assert.equal(await a.finishCheck(msg), false);
  assert.notEqual(msg.flags.spycraft2.resolved, true);
  const before = msg.flags.spycraft2.effectiveTotal;
  await a.boostCheck(msg, { bonusPoolId: id });
  assert.equal(msg.flags.spycraft2.effectiveTotal, before + 6);
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(a.system.bonusActionDice[id].remaining, 0);
  assert.equal(msg.flags.spycraft2.requiredBonusSpent, true);
  assert.equal(msg.flags.spycraft2.boostSpent, 1);
  await a.finishCheck(msg);
  assert.equal(msg.flags.spycraft2.resolved, true);
  assert.equal(a.system.resourceUses.iKnowWhatDoing.used, 1);
});
test("ordinary controls cannot spend the restricted die; bonuses apply after the original cap and duplicate pool spending is blocked", async () => {
  reset();
  const a = new SpycraftActor();
  a.system.skillTotals.athletics.ranks = 0;
  a.system.skillTotals.athletics.cap = 15;
  a.system.skillTotals.athletics.totals[0].total = 30;
  const { msg } = await grant(a),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  assert.equal(msg.flags.spycraft2.effectiveTotal, 15);
  let executed = false;
  await a.spendActionDice(1, () => {
    executed = true;
  });
  assert.equal(executed, false);
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  await Promise.all([a.boostCheck(msg, { bonusPoolId: id }), a.boostCheck(msg, { bonusPoolId: id })]);
  assert.equal(msg.flags.spycraft2.effectiveTotal, 21);
  assert.equal(msg.flags.spycraft2.boostSpent, 1);
  assert.equal(a.system.bonusActionDice[id].remaining, 0);
});
test("an error decision settled elsewhere while the GC answers it for a boost stops the boost before anything is paid", async () => {
  reset();
  natural = 1;
  const { registerActorPrompts, registeredActorPrompt } = await import("../module/documents/actor/prompts.mjs");
  const decide = registeredActorPrompt("outcomes.boostCheck2");
  const { a, msg } = await grant(),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  registerActorPrompts({
    "outcomes.boostCheck2": async () => {
      // Another GM settles the opponents' decision while this one is still answering.
      msg.flags.spycraft2.errorActivationDeclined = true;
      return { errorDeclined: false };
    }
  });
  try {
    await assert.rejects(a.boostCheck(msg, { bonusPoolId: id }), /error decision was settled/);
    assert.equal(a.system.bonusActionDice[id].remaining, 1);
    assert.equal(msg.flags.spycraft2.boostSpent ?? 0, 0);
  } finally {
    registerActorPrompts({ "outcomes.boostCheck2": decide });
  }
});
test("an error must be declined before its compulsory die is applied; activated critical failure forfeits the die without restoring the scene use", async () => {
  reset();
  natural = 1;
  const { a, msg } = await grant(),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  await a.boostCheck(msg, { bonusPoolId: id, errorDeclined: false });
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  assert.equal(msg.flags.spycraft2.boostSpent, 0);
  msg.flags.spycraft2.criticalFailure = true;
  msg.flags.spycraft2.successConfirmed = false;
  msg.flags.spycraft2.errorConfirmed = true;
  await a.finishCheck(msg);
  assert.equal(a.system.bonusActionDice[id].remaining, 0);
  assert.equal(a.system.bonusActionDice[id].forfeited, true);
  assert.equal(a.system.resourceUses.iKnowWhatDoing.used, 1);
  reset();
  natural = 1;
  const next = await grant();
  await next.a.boostCheck(next.msg, { bonusPoolId: next.msg.flags.spycraft2.requiredBonusPoolId, errorDeclined: true });
  assert.equal(next.msg.flags.spycraft2.requiredBonusSpent, true);
  assert.equal(next.msg.flags.spycraft2.errorActivationDeclined, true);
});
test("failed original posting or pool writes remove partial state and refund the source; an undeletable committed check keeps its use spent", async () => {
  for (const failure of ["post", "pool"]) {
    reset();
    const a = new SpycraftActor();
    failOriginalPost = failure === "post";
    failPoolWrite = failure === "pool";
    await assert.rejects(a.rollSkill("athletics", "str", { gearStatus: "available", ...options }), /failed/);
    assert.equal(Object.hasOwn(a.system.resourceUses, "iKnowWhatDoing"), false);
    assert.equal(Object.keys(a.system.bonusActionDice).length, 0);
    assert.equal(messages.filter(m => !m.deleted).length, 0);
  }
  reset();
  const a = new SpycraftActor();
  failPoolWrite = true;
  failDelete = true;
  const msg = await a.rollSkill("athletics", "str", { gearStatus: "available", ...options });
  assert.ok(msg);
  assert.equal(a.system.resourceUses.iKnowWhatDoing.used, 1);
  assert.match(warnings.join(""), /use and costs remain spent/);
});
test("failed result updates refund the pool; supplementary post failures preserve an already-applied boost and warn against retrying", async () => {
  reset();
  const { a, msg } = await grant(),
    id = msg.flags.spycraft2.requiredBonusPoolId,
    before = msg.flags.spycraft2.effectiveTotal;
  failCheckUpdate = true;
  await assert.rejects(a.boostCheck(msg, { bonusPoolId: id }), /check update failed/);
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  assert.equal(msg.flags.spycraft2.effectiveTotal, before);
  failSupplement = true;
  await a.boostCheck(msg, { bonusPoolId: id });
  assert.equal(a.system.bonusActionDice[id].remaining, 0);
  assert.equal(msg.flags.spycraft2.effectiveTotal, before + 6);
  assert.match(warnings.join(""), /boost was applied/);
  const ordinary = new SpycraftActor();
  ordinary.system.actionDice.value = 1;
  const other = await ordinary.rollCheck("1d20 + @total", { total: 5 }, { checkKind: "skill" });
  await ordinary.boostCheck(other, { count: 1 });
  assert.equal(ordinary.system.actionDice.value, 0);
  assert.equal(other.flags.spycraft2.boostSpent, 1);
});
test("unspent compulsory dice follow allowed rerolls, spent bonuses are never duplicated, and unused dice expire with their session", async () => {
  reset();
  const { a, msg } = await grant(),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  const replacement = await a.rerollCheck(msg, { resource: "perfect", failed: true });
  assert.equal(replacement.flags.spycraft2.requiredBonusPoolId, id);
  assert.equal(a.system.bonusActionDice[id].messageUuid, replacement.uuid);
  assert.equal(a.system.bonusActionDice[id].originalMessageUuid, msg.uuid);
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  assert.equal(a.system.resourceUses.iKnowWhatDoing.used, 1);
  assert.equal(a.system.resourceUses.perfect.used, 1);
  assert.equal(msg.flags.spycraft2.bonusTransferredTo, replacement.uuid);
  await a.boostCheck(msg, { bonusPoolId: id });
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  await a.boostCheck(replacement, { bonusPoolId: id });
  assert.equal(a.system.bonusActionDice[id].remaining, 0);
  assert.equal(replacement.flags.spycraft2.requiredBonusSpent, true);
  reset();
  const spent = await grant(),
    spentId = spent.msg.flags.spycraft2.requiredBonusPoolId;
  await spent.a.boostCheck(spent.msg, { bonusPoolId: spentId });
  const rerolled = await spent.a.rerollCheck(spent.msg, { resource: "perfect", failed: true });
  assert.equal(rerolled.flags.spycraft2.requiredBonusPoolId, null);
  assert.equal(rerolled.flags.spycraft2.boostSpent, 0);
  assert.equal(spent.a.system.bonusActionDice[spentId].remaining, 0);
  reset();
  const next = await grant(),
    oldId = next.msg.flags.spycraft2.requiredBonusPoolId;
  periods.session = "next";
  periods.scene = "two";
  await next.a.boostCheck(next.msg, { bonusPoolId: oldId });
  assert.equal(next.msg.flags.spycraft2.boostSpent, 0);
  await next.a.finishCheck(next.msg);
  assert.equal(next.a.system.bonusActionDice[oldId].remaining, 0);
  assert.equal(next.a.system.bonusActionDice[oldId].forfeited, true);
  assert.ok(await next.a.rollSkill("athletics", "str", { gearStatus: "available", ...options }));
});
test("passive checks keep ordinary boosts disabled; only the linked compulsory class die may be applied by the GC", async () => {
  reset();
  const a = new SpycraftActor();
  game.user.isGM = false;
  const passive = cfg.skills.blend.checks.find(c => c.mode.includes("Passive")),
    opts = { check: passive.id, iKnowWhatDoing: true, difficultyClass: 30 };
  await assert.rejects(a.rollSkill("blend", "dex", { gearStatus: "available", ...opts }), /GC resolves/);
  assert.equal(Object.hasOwn(a.system.resourceUses, "iKnowWhatDoing"), false);
  game.user.isGM = true;
  const msg = await a.rollSkill("blend", "dex", { gearStatus: "available", ...opts }),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  assert.equal(msg.flags.spycraft2.actionDiceAllowed, false);
  assert.equal(msg.blind, true);
  assert.equal(
    actionDieBoostPlan({ ...a.system, actionDice: { value: 2, die: 6 } }, msg.flags.spycraft2).blocked,
    true
  );
  await a.boostCheck(msg, { bonusPoolId: id });
  assert.equal(msg.flags.spycraft2.requiredBonusSpent, true);
  assert.equal(msg.flags.spycraft2.actionDiceAllowed, false);
});
test("queued skill rolls re-evaluate current modifiers and reject gear removed before resource execution", async () => {
  reset();
  const a = new SpycraftActor();
  a._actionDieQueue = Promise.resolve().then(() => {
    a.system.skillTotals.athletics.totals[0].total = 17;
    a.system.activeFeatNames = ["Fortune Favors the Bold"];
  });
  const msg = await a.rollSkill("athletics", "str", { gearStatus: "available", ...options });
  assert.equal(msg.flags.spycraft2.rawTotal, 22);
  assert.equal(a.system.bonusActionDice[msg.flags.spycraft2.requiredBonusPoolId].die, 12);
  const b = new SpycraftActor();
  b.items.set("gear", { id: "gear", type: "gear", system: { gearCategory: "E", quantity: 1 } });
  b._actionDieQueue = Promise.resolve().then(() => b.items.delete("gear"));
  await assert.rejects(
    b.rollSkill("athletics", "str", { gearStatus: "available", ...options, gearItem: "gear" }),
    /no longer available/
  );
  assert.equal(Object.hasOwn(b.system.resourceUses, "iKnowWhatDoing"), false);
});

test("the real ability registry grants exactly one scene use at Stuntman 8 and scene changes do not invent an expiry for an unfinished linked check", async () => {
  const s = base();
  s.classLevels.stuntman = 7;
  assert.equal(
    limitedUseAbilities(s, [], cfg).some(r => r.id === "iKnowWhatDoing"),
    false
  );
  s.classLevels.stuntman = 8;
  const spec = limitedUseAbilities(s, [], cfg).find(r => r.id === "iKnowWhatDoing");
  assert.equal(spec.limit, 1);
  assert.equal(spec.period, "scene");
  assert.equal(spec.cost, 0);
  reset();
  const { a, msg } = await grant(),
    old = msg.flags.spycraft2.requiredBonusPoolId;
  periods.scene = "two";
  const next = await a.rollSkill("athletics", "str", { gearStatus: "available", ...options }),
    id = next.flags.spycraft2.requiredBonusPoolId;
  assert.notEqual(id, old);
  await a.boostCheck(msg, { bonusPoolId: old });
  assert.equal(msg.flags.spycraft2.requiredBonusSpent, true);
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  await a.boostCheck(next, { bonusPoolId: id });
  assert.equal(next.flags.spycraft2.requiredBonusSpent, true);
});
test("Bright Idea’s callback status never becomes a compulsory-pool flag after fresh skill re-evaluation", async () => {
  reset();
  const a = new SpycraftActor();
  a.system.skillTotals.electronics = {
    name: "Electronics",
    ability: "int",
    ranks: 4,
    cap: 30,
    threat: 20,
    totals: [{ ability: "int", total: 5 }],
    bonusEntries: []
  };
  a.system.classLevels.scientist = 3;
  a.system.limitedUses.push({
    id: "brightIdeaScientist",
    name: "Bright Idea (Scientist)",
    limit: 2,
    period: "session",
    cost: 0,
    workflow: "brightIdea"
  });
  dialog = async () => ({ chosen: "1" });
  const check = cfg.skills.electronics.checks.find(c => c.id === "repair"),
    msg = await a.rollSkill("electronics", "int", { gearStatus: "available", check: check.id, brightIdea: true });
  assert.equal(msg.flags.spycraft2.requiredBonusPoolId, null);
  assert.equal(msg.flags.spycraft2.alternatives.length, 2);
  assert.equal(Object.keys(a.system.bonusActionDice).length, 0);
  assert.equal(a.system.resourceUses.brightIdeaScientist.used, 1);
});

test("the required-die dialog preselects its pool and retains core-doubling and Calculating choices", async () => {
  reset();
  const { a, msg } = await grant(),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  a.system.coreClassIds = ["intruder", "schemer"];
  a.system.abilities.int.mod = 9;
  msg.flags.spycraft2.ability = "dex";
  a.system.bonusActionDice[id].ability = "dex";
  let opened = false;
  dialog = async options => {
    opened = true;
    assert.ok(options.content.includes(`value="${id}" selected`));
    assert.match(options.content, /name="calculating"/);
    // The opening-round box only matters to a Counterterrorist and is left out for anyone else.
    assert.doesNotMatch(options.content, /name="openingRound"/);
    return { bonusPoolId: id, count: "1", calculating: true, errorDeclined: true };
  };
  const boosted = await a.boostCheck(msg, { bonusPoolId: id, askOptions: true });
  assert.equal(opened, true);
  assert.equal(boosted.added, 17);
  assert.equal(msg.flags.spycraft2.lastBoostDice.length, 2);
  assert.equal(a.system.bonusActionDice[id].remaining, 0);
  assert.equal(a.system.actionDice.value, 0);
});

test("RAW p.81 School of Hard Knocks gains one default-type die per activated error, with one Bold upgrade and no core restriction", () => {
  const s = base(),
    check = { errorConfirmed: true };
  assert.equal(hardKnocksGainPlan(s, check, { kind: "failure", careerDie: 6 }).units, 1);
  assert.equal(hardKnocksGainPlan(s, check, { kind: "failure", careerDie: 6 }).die, 6);
  s.activeFeatNames = ["Fortune Favors the Bold"];
  assert.equal(hardKnocksGainPlan(s, check, { kind: "failure", careerDie: 6 }).die, 8);
  for (const patch of [
    { errorConfirmed: false },
    { schoolOfHardKnocks: {} },
    { criticalFailure: true },
    { resolved: true },
    { superseded: "other" }
  ])
    assert.equal(hardKnocksGainPlan(s, { ...check, ...patch }, { kind: "failure", careerDie: 6 }), null);
  assert.equal(hardKnocksGainPlan(s, check, { kind: "success", careerDie: 6 }), null);
  s.classLevels.stuntman = 7;
  assert.equal(hardKnocksGainPlan(s, check, { kind: "failure", careerDie: 6 }), null);
});
async function criticalFixture() {
  const a = new SpycraftActor(),
    payer = new SpycraftActor();
  payer.uuid = "Actor.opponent";
  payer.system.actionDice.value = 5;
  natural = 1;
  const msg = await a.rollCheck("1d20 + @total", { total: 5 }, { checkKind: "skill", skillKey: "athletics", error: 1 });
  await a.confirmCheckOutcome(msg, { succeeded: false });
  return {
    a,
    payer,
    msg,
    input: {
      kind: "failure",
      payer,
      baseCost: 3,
      effect: "GC confirmed critical failure",
      effectConfirmed: true,
      opponent: true,
      lineOfSight: true
    }
  };
}
test("critical activation grants one School die despite three opponent dice spent; duplicate activation gives no extra die/XP or GC gain", async () => {
  reset();
  const { a, payer, msg, input } = await criticalFixture();
  await a.activateCritical(msg, input);
  assert.equal(a.system.actionDice.value, 1);
  assert.equal(payer.system.actionDice.value, 2);
  assert.deepEqual(msg.flags.spycraft2.schoolOfHardKnocks, { count: 1, units: 1, die: 6 });
  assert.equal(a.system.actionDieAwards.m.count, 2);
  assert.equal(a.system.xp, 10);
  assert.match(msg.flavor, /School of Hard Knocks/);
  await a.activateCritical(msg, input);
  assert.equal(a.system.actionDice.value, 1);
  assert.equal(payer.system.actionDice.value, 2);
});
test("failed critical record updates or die credits refund both participants and leave the error available for a reviewed retry", async () => {
  for (const kind of ["record", "credit"]) {
    reset();
    const { a, payer, msg, input } = await criticalFixture();
    failCheckUpdate = kind === "record";
    a.failDiceCredit = kind === "credit";
    await assert.rejects(a.activateCritical(msg, input), /failed/);
    assert.equal(a.system.actionDice.value, 0);
    assert.equal(payer.system.actionDice.value, 5);
    assert.equal(msg.flags.spycraft2.criticalFailure, undefined);
    assert.equal(msg.flags.spycraft2.schoolOfHardKnocks, undefined);
    a.failDiceCredit = false;
    await a.activateCritical(msg, input);
    assert.equal(a.system.actionDice.value, 1);
    assert.equal(payer.system.actionDice.value, 2);
  }
});
test("zero-cost Unreliable error activation still triggers School of Hard Knocks because the rule requires activation rather than a positive payment", async () => {
  reset();
  const { a, payer, msg, input } = await criticalFixture();
  msg.flags.spycraft2.weaponQualities = "UNR";
  payer.system.actionDice.value = 0;
  await a.activateCritical(msg, { ...input, baseCost: 1 });
  assert.equal(msg.flags.spycraft2.criticalActivation.cost, 0);
  assert.equal(a.system.actionDice.value, 1);
  assert.equal(payer.system.actionDice.value, 0);
});

test("a reroll allowed after critical failure carries the unused die, charges its normal cost and preserves a single class grant", async () => {
  reset();
  const { a, msg } = await grant(),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  a.system.actionDice.value = 1;
  a.system.limitedUses.push({
    id: "meticulous",
    name: "Meticulous",
    workflow: "reroll",
    period: "scene",
    limit: 1,
    cost: 1,
    skill: "athletics",
    focuses: []
  });
  msg.flags.spycraft2.criticalFailure = true;
  msg.flags.spycraft2.successConfirmed = false;
  const replacement = await a.rerollCheck(msg, { resource: "meticulous", failed: true, criticalFailure: true });
  assert.equal(replacement.flags.spycraft2.requiredBonusPoolId, id);
  assert.equal(replacement.flags.spycraft2.criticalFailure, undefined);
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(Object.keys(a.system.bonusActionDice).length, 1);
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  await a.boostCheck(replacement, { bonusPoolId: id });
  assert.equal(a.system.bonusActionDice[id].remaining, 0);
});
test("failed replacement finalization restores the original bonus binding; stale reroll decisions refund their source without rolling", async () => {
  reset();
  const { a, msg } = await grant(),
    id = msg.flags.spycraft2.requiredBonusPoolId;
  failCheckUpdate = false;
  const original = msg.update.bind(msg);
  msg.update = async patch => {
    if (patch["flags.spycraft2.superseded"]) throw Error("finalization failed");
    return original(patch);
  };
  await assert.rejects(a.rerollCheck(msg, { resource: "perfect", failed: true }), /finalization failed/);
  assert.equal(a.system.bonusActionDice[id].messageUuid, msg.uuid);
  assert.equal(a.system.bonusActionDice[id].remaining, 1);
  assert.equal(Object.hasOwn(a.system.resourceUses, "perfect"), false);
  assert.equal(messages.filter(m => !m.deleted).length, 1);
  msg.update = original;
  dialog = async () => {
    msg.flags.spycraft2.rawTotal += 1;
    return { resource: "perfect", failed: true };
  };
  await assert.rejects(a.rerollCheck(msg), /roll changed/);
  assert.equal(Object.hasOwn(a.system.resourceUses, "perfect"), false);
  assert.equal(messages.filter(m => !m.deleted).length, 1);
});

function masterActor() {
  reset();
  const a = new SpycraftActor();
  a.system.classLevels.schemer = 8;
  a.system.worldTime = 0;
  a.system.limitedUses = limitedUseAbilities(a.system, [], cfg);
  game.messages = messages;
  ChatMessage.create = async data => {
    if (failOriginalPost) throw Error("grant post failed");
    const m = new Message(data);
    messages.push(m);
    return m;
  };
  return a;
}
const activateMaster = a => a.activateMasterPlan({ freeActionConfirmed: true });
function masterPoolState({ bold = false } = {}) {
  const s = {
      ...base(),
      classLevels: { schemer: 8 },
      worldTime: 0,
      activeFeatNames: bold ? ["Fortune Favors the Bold"] : []
    },
    gain = masterPlanGainPlan(s),
    pool = masterPlanPool(s, gain, { id: "master" });
  s.bonusActionDice.master = pool;
  return { s, pool };
}
test("Master Plan is a free-action Schemer 8 mission ability granting the current positive INT modifier in d4s", () => {
  for (let level = 0; level <= 10; level++) {
    const s = { ...base(), classLevels: { schemer: level }, worldTime: 0 },
      spec = limitedUseAbilities(s, [], cfg).find(s => s.id === "masterPlan");
    assert.equal(!!spec, level >= 8);
    if (spec) {
      assert.equal(spec.period, "mission");
      assert.equal(spec.limit, 1);
      assert.equal(spec.cost, 0);
      assert.equal(spec.workflow, "masterPlan");
      assert.equal(masterPlanGainPlan(s).units, 4);
    } else assert.throws(() => masterPlanGainPlan(s), /Schemer level 8/);
  }
  for (const mod of [-1, 0, NaN, 1.5])
    assert.throws(
      () => masterPlanGainPlan({ ...base(), classLevels: { schemer: 8 }, abilities: { int: { mod } } }),
      /positive/
    );
});
test("Master Plan freezes its count and fixed die at gain, applying Bold once and preserving ordinary balances and award/XP records", () => {
  for (const bold of [false, true]) {
    const { s, pool } = masterPoolState({ bold });
    assert.equal(pool.die, bold ? 6 : 4);
    assert.equal(pool.granted, 4);
    assert.equal(pool.remaining, 4);
    assert.equal(pool.baseDie, 4);
    s.abilities.int.mod = 9;
    s.activeFeatNames = [];
    s.actionDice.die = 12;
    assert.equal(unrestrictedBonusPoolStatus(s, "master").die, pool.die);
    assert.equal(unrestrictedBonusPoolStatus(s, "master").available, 4);
    assert.equal(s.actionDice.value, 0);
    assert.equal(s.actionDieAwards.m.count, 2);
    assert.equal(s.xp, 10);
  }
});
test("Master Plan expires at scene/session boundaries, retains mission provenance without inventing mission-only expiry, and rejects corrupt grants", () => {
  const { s, pool } = masterPoolState();
  assert.equal(unrestrictedBonusPoolStatus(s, "master").available, 4);
  assert.equal(
    unrestrictedBonusPoolStatus(s, "master", { periods: { ...s.usagePeriods, mission: "next" } }).available,
    4
  );
  for (const key of ["scene", "session"])
    assert.equal(
      unrestrictedBonusPoolStatus(s, "master", { periods: { ...s.usagePeriods, [key]: "next" } }).available,
      0
    );
  for (const patch of [
    { die: 8 },
    { remaining: 5 },
    { granted: 5 },
    { baseCount: 0 },
    { unrestricted: false },
    { at: 1 },
    { needsReview: true },
    { scene: "" }
  ]) {
    s.bonusActionDice.master = { ...pool, ...patch };
    assert.equal(unrestrictedBonusPoolStatus(s, "master").needsReview, true);
  }
  assert.throws(() => masterPlanPool(s, masterPlanGainPlan(s), { id: "master" }), /identifier/);
});
test("Master Plan check boosts use their own die and ordinary check permissions, core doubling, Calculating and damage spending limit", () => {
  const { s } = masterPoolState();
  s.coreClassIds = ["soldier", "schemer"];
  s.actionDice.explodeAt = 5;
  const msg = { flags: { spycraft2: { ...checkForMaster(), checkKind: "attack" } } },
    p = checkBonusBoostPlan(s, msg, { bonusPoolId: "master", calculating: true });
  assert.equal(p.die, 4);
  assert.equal(p.explodeAt, 3);
  assert.equal(p.rolls, 2);
  assert.equal(p.calculating, true);
  for (const kind of ["skill", "knowledge", "save", "ability", "check", "damage"]) {
    const m = { flags: { spycraft2: { ...checkForMaster(), checkKind: kind } } };
    assert.equal(checkBonusBoostPlan(s, m, { bonusPoolId: "master" }).blocked, false, kind);
  }
  for (const patch of [
    { actionDiceAllowed: false },
    { resolved: true },
    { superseded: "other" },
    { criticalFailure: true },
    { checkMethod: "take10" },
    { checkMethod: "take20" }
  ])
    assert.equal(
      unrestrictedBonusPoolForCheck(s, "master", { flags: { spycraft2: { ...checkForMaster(), ...patch } } }).available,
      0
    );
  assert.equal(
    checkBonusBoostPlan(
      s,
      { flags: { spycraft2: { ...checkForMaster(), checkKind: "damage", boostSpent: 1 } } },
      { bonusPoolId: "master" }
    ).blocked,
    true
  );
});
function checkForMaster() {
  return {
    actorUuid: "Actor.bonus",
    checkKind: "skill",
    checkMethod: "roll",
    skillKey: "athletics",
    ability: "str",
    rawTotal: 10,
    effectiveTotal: 10,
    naturalDie: 5,
    error: 1,
    threat: 20,
    cap: 30,
    boostSpent: 0,
    boostTotal: 0,
    actionDiceAllowed: true
  };
}
test("competing Master Plan activations grant once with zero ordinary dice and do not award XP or GC dice", async () => {
  const a = masterActor();
  await Promise.all([activateMaster(a), activateMaster(a)]);
  const pools = Object.values(a.system.bonusActionDice);
  assert.equal(pools.length, 1);
  assert.equal(pools[0].die, 4);
  assert.equal(pools[0].remaining, 4);
  assert.equal(a.system.resourceUses.masterPlan.used, 1);
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(a.system.actionDieAwards.m.count, 2);
  assert.equal(a.system.xp, 10);
  assert.equal(messages.filter(m => m.flags?.spycraft2?.masterPlanPoolId).length, 1);
});
test("Master Plan dice boost a recorded result without conversion to the ordinary career die or ordinary balance", async () => {
  const a = masterActor(),
    pool = await activateMaster(a),
    msg = new Message({ flags: { spycraft2: checkForMaster() } });
  await a.boostCheck(msg, { bonusPoolId: pool.id, count: 2 });
  assert.equal(a.system.bonusActionDice[pool.id].remaining, 2);
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(msg.flags.spycraft2.effectiveTotal, 22);
  assert.equal(msg.flags.spycraft2.bonusBoosts[0].die, 4);
  assert.equal(msg.flags.spycraft2.bonusBoosts[0].count, 2);
  assert.equal(msg.flags.spycraft2.requiredBonusSpent, undefined);
  assert.equal(a.system.resourceUses.masterPlan.used, 1);
});
test("spending Master Plan on a check with a compulsory class die never marks that other pool spent", async () => {
  const a = masterActor(),
    { msg } = await grant(a),
    required = msg.flags.spycraft2.requiredBonusPoolId,
    pool = await activateMaster(a);
  await a.boostCheck(msg, { bonusPoolId: pool.id });
  assert.equal(msg.flags.spycraft2.requiredBonusSpent, false);
  assert.equal(a.system.bonusActionDice[required].remaining, 1);
  assert.equal(await a.finishCheck(msg), false);
  await a.boostCheck(msg, { bonusPoolId: required });
  assert.equal(msg.flags.spycraft2.requiredBonusSpent, true);
  assert.equal(a.system.bonusActionDice[required].remaining, 0);
  assert.equal(a.system.actionDice.value, 0);
});
test("a scene change during a bonus roll blocks payment and result changes; expired grants cannot spend later", async () => {
  const a = masterActor(),
    pool = await activateMaster(a),
    msg = new Message({ flags: { spycraft2: checkForMaster() } }),
    evaluate = Roll.prototype.evaluate;
  Roll.prototype.evaluate = async function () {
    periods.scene = "after";
    return evaluate.call(this);
  };
  try {
    await assert.rejects(a.boostCheck(msg, { bonusPoolId: pool.id }), /expired/);
  } finally {
    Roll.prototype.evaluate = evaluate;
  }
  assert.equal(a.system.bonusActionDice[pool.id].remaining, 4);
  assert.equal(msg.flags.spycraft2.boostSpent, 0);
  assert.equal(msg.flags.spycraft2.effectiveTotal, 10);
  assert.equal(await a.boostCheck(msg, { bonusPoolId: pool.id }), null);
});
test("failed Master Plan posts or grant writes remove partial grants and refund the mission use", async () => {
  for (const failure of ["post", "pool", "commit"]) {
    const a = masterActor();
    failOriginalPost = failure === "post";
    failPoolWrite = failure === "pool";
    if (failure === "commit") {
      const update = a.update.bind(a);
      let once = true;
      a.update = async patch => {
        await update(patch);
        if (once && Object.keys(patch).some(k => /^system.bonusActionDice.[^.]+$/.test(k))) {
          once = false;
          throw Error("pool committed then failed");
        }
      };
    }
    await assert.rejects(activateMaster(a), /failed/);
    assert.equal(Object.keys(a.system.bonusActionDice).length, 0);
    assert.equal(a.system.resourceUses.masterPlan, undefined);
    assert.equal(a.system.actionDice.value, 0);
  }
});
test("a receipt that commits before failing is removed on rollback; failed cleanup keeps the live grant and mission use for review", async () => {
  for (const cleanupFails of [false, true]) {
    const a = masterActor();
    ChatMessage.create = async data => {
      const m = new Message(data);
      messages.push(m);
      throw Error("post committed then failed");
    };
    failDelete = cleanupFails;
    if (cleanupFails) {
      const result = await activateMaster(a);
      assert.equal(result.needsReview, true);
      assert.equal(a.system.resourceUses.masterPlan.used, 1);
      const pool = Object.values(a.system.bonusActionDice)[0];
      assert.equal(pool.needsReview, true);
      assert.equal(unrestrictedBonusPoolStatus(a.system, pool.id, { periods }).available, 0);
      assert.equal(await activateMaster(a), null);
    } else {
      await assert.rejects(activateMaster(a), /post committed/);
      assert.equal(Object.keys(a.system.bonusActionDice).length, 0);
      assert.equal(a.system.resourceUses.masterPlan, undefined);
      assert.equal(messages.filter(m => !m.deleted).length, 0);
    }
  }
});
test("a failed boosted-result write restores only the selected Master Plan balance while retaining the mission use", async () => {
  const a = masterActor(),
    pool = await activateMaster(a),
    msg = new Message({ flags: { spycraft2: checkForMaster() } });
  failCheckUpdate = true;
  await assert.rejects(a.boostCheck(msg, { bonusPoolId: pool.id }), /check update/);
  assert.equal(a.system.bonusActionDice[pool.id].remaining, 4);
  assert.equal(a.system.resourceUses.masterPlan.used, 1);
  assert.equal(a.system.actionDice.value, 0);
  assert.equal(msg.flags.spycraft2.boostSpent, 0);
});
test("Master Plan rechecks periods, INT, the free-action turn and incapacities before grant, preserving the mission use when blocked", async () => {
  for (const change of ["period", "int", "turn", "unconscious"]) {
    const a = masterActor();
    dialog = async () => {
      if (change === "period") periods.scene = "later";
      if (change === "int") a.system.abilities.int.mod = 5;
      if (change === "turn")
        game.combat = {
          started: true,
          id: "c",
          round: 1,
          combatants: [{ actor: a }],
          combatant: { actor: { uuid: "Other" } }
        };
      if (change === "unconscious") a.system.conditionContext = { unconscious: true };
      return { freeActionConfirmed: true };
    };
    try {
      await assert.rejects(a.activateMasterPlan());
      assert.equal(a.system.resourceUses.masterPlan, undefined);
      assert.equal(Object.keys(a.system.bonusActionDice).length, 0);
    } finally {
      game.combat = null;
    }
  }
});

test("School credit and critical receipt errors after commitment retain one grant and one opponent payment", async () => {
  for (const boundary of ["credit", "message"]) {
    reset();
    const { a, payer, msg, input } = await criticalFixture(),
      update = a.update.bind(a),
      post = msg.update.bind(msg);
    let fired = false;
    a.update = async patch => {
      await update(patch);
      if (boundary === "credit" && patch["flags.spycraft2.hardKnocksCredit"] && !fired) {
        fired = true;
        throw Error("credit committed");
      }
    };
    msg.update = async patch => {
      await post(patch);
      if (boundary === "message" && patch["flags.spycraft2"]?.criticalFailure && !fired) {
        fired = true;
        throw Error("receipt committed");
      }
    };
    await a.activateCritical(msg, input);
    assert.equal(a.system.actionDice.value, 1);
    assert.equal(payer.system.actionDice.value, 2);
    assert.equal(msg.flags.spycraft2.criticalFailure, true);
    assert.equal(a.flags.spycraft2.hardKnocksCredit.id, msg.flags.spycraft2.criticalActivation.paymentReceiptId);
    await a.activateCritical(msg, input);
    assert.equal(a.system.actionDice.value, 1);
  }
});
test("School credit rollback preserves later gains and recognizes committed restoration errors", async () => {
  reset();
  const { a, payer, msg, input } = await criticalFixture(),
    update = a.update.bind(a);
  let rolledBack = false;
  msg.update = async () => {
    a.system.actionDice.value += 2;
    throw Error("receipt failed");
  };
  a.update = async patch => {
    await update(patch);
    if (Object.keys(patch).includes("flags.spycraft2.-=hardKnocksCredit")) {
      rolledBack = true;
      throw Error("rollback committed");
    }
  };
  await assert.rejects(a.activateCritical(msg, input), /receipt failed/);
  assert.equal(rolledBack, true);
  assert.equal(a.system.actionDice.value, 2);
  assert.equal(payer.system.actionDice.value, 5);
  assert.equal(a.flags.spycraft2.hardKnocksCredit, undefined);
  assert.equal(a.flags.spycraft2.actionDiceSettlementReview, undefined);
});
test("uncertain School credit cleanup blocks free reactivation and records target and payer reviews", async () => {
  reset();
  const { a, payer, msg, input } = await criticalFixture(),
    update = a.update.bind(a);
  msg.update = async () => {
    throw Error("receipt failed");
  };
  a.update = async patch => {
    if (Object.keys(patch).includes("flags.spycraft2.-=hardKnocksCredit")) throw Error("rollback rejected");
    return update(patch);
  };
  await assert.rejects(a.activateCritical(msg, input), /safely restored/);
  assert.equal(a.system.actionDice.value, 1);
  assert.equal(payer.system.actionDice.value, 2);
  assert.equal(a.flags.spycraft2.actionDiceSettlementReview.needsReview, true);
  assert.equal(payer.flags.spycraft2.actionDiceSettlementReview.needsReview, true);
  msg.flags.spycraft2.weaponQualities = "UNR";
  await a.activateCritical(msg, { ...input, baseCost: 1 });
  assert.equal(a.system.actionDice.value, 1);
  assert.equal(msg.flags.spycraft2.criticalFailure, undefined);
});
