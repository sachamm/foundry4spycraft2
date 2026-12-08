import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ASSISTANT_SOURCES,
  assistantSource,
  assistantSummonPlan,
  assistantGroupStatus,
  assistantWithdrawalPlan
} from "../module/rules/summoned-assistants.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
const classes = JSON.parse(readFileSync(new URL("../src/data/classes.json", import.meta.url))),
  settings = { mission: "m", session: "s", scene: "scene0", sceneSequence: 0 };
const options = {
  city: "Vancouver",
  population: 10000,
  quickContactConfirmed: true,
  nonCombatConfirmed: true,
  gcHelpApproved: true
};
function build(id = "faculty", level = 20) {
  const d = ASSISTANT_SOURCES[id],
    c = classes.find(c => c.key === d.classId),
    list = c.choiceLists.find(l => l.options.some(o => o.name === d.name)),
    index = c.choiceSchedule.findIndex(s => s.list === list.key),
    option = list.options.find(o => o.name === d.name),
    item = {
      id: c.key,
      name: c.name,
      type: "class",
      system: { ...c, identifier: c.key, vitalityDie: c.vitality, choices: { [index]: option.index } }
    },
    system = {
      abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 12 }])),
      progression: Array.from({ length: level }, () => ({ classId: c.key, vitality: 6, skills: {} })),
      actionDice: { value: 0 },
      usagePeriods: { ...settings },
      assistantGroups: []
    };
  return { system, items: [item], minimum: c.choiceSchedule[index].level };
}
function compute(id = "faculty", level = 20) {
  const { system, items } = build(id, level);
  return { system: computeAgent(system, items, cfg), items };
}
function group(system, id = "faculty", patch = {}) {
  return assistantSummonPlan(system, id, { ...options, groupId: "group1", ...patch });
}
test("all three native class sources require their selected milestone, use starting dice rather than remaining dice and specify Tier II with exact kit scope", () => {
  assert.equal(Object.keys(ASSISTANT_SOURCES).length, 3);
  for (const [id, d] of Object.entries(ASSISTANT_SOURCES)) {
    const minimum = build(id).minimum;
    for (let level = 0; level <= 20; level++) {
      const { system } = compute(id, level),
        source = assistantSource(system, id);
      assert.equal(!!source, level >= minimum, id + "/" + level);
      if (source) {
        const g = group(system, id);
        assert.equal(g.count, system.actionDice.max);
        assert.equal(g.tier, 2);
        assert.equal(g.template, d.template);
        assert.equal(g.kitGrade, id === "friendsOnForce" ? 0 : 1);
        assert.equal(system.actionDice.value, 0);
        const spec = system.limitedUses.find(s => s.id === id);
        assert.equal(spec.limit, 1);
        assert.equal(spec.period, "mission");
        assert.equal(spec.cost, 0);
      }
    }
    const b = build(id);
    b.items[0].system.choices = {};
    assert.equal(assistantSource(computeAgent(b.system, b.items, cfg), id), null);
  }
  assert.equal(assistantSource(compute().system, "constructor"), null);
});
test("city population, quick contact, approved non-combat help, unique history and safe counters are all mandatory", () => {
  const { system } = compute();
  for (const patch of [
    { city: " " },
    { population: 9999 },
    { population: 10000.5 },
    { population: "10000" },
    { quickContactConfirmed: "true" },
    { nonCombatConfirmed: false },
    { gcHelpApproved: false },
    { groupId: "" }
  ])
    assert.throws(() => group(system, "faculty", patch));
  assert.equal(group(system).population, 10000);
  for (const count of [-1, 0, Infinity, 1.5])
    assert.throws(() => group({ ...system, actionDice: { max: count } }), /starting/);
  assert.throws(() => group({ ...system, assistantGroups: [group(system)] }), /new group/);
  for (const sequence of [-1, 1.5, Number.MAX_SAFE_INTEGER])
    assert.throws(() => group({ ...system, usagePeriods: { ...settings, sceneSequence: sequence } }), /scene sequence/);
});
test("groups persist through the following scene, expire at its end, retain frozen count across sessions/missions and refuse malformed scene/group history", () => {
  const { system } = compute(),
    g = group(system);
  for (let n = 0; n <= 3; n++) {
    const s = {
      ...system,
      usagePeriods: { ...settings, scene: n ? "next" + n : "scene0", sceneSequence: n, mission: "new", session: "new" }
    };
    assert.equal(assistantGroupStatus(s, g).active, n < 2);
    assert.equal(assistantGroupStatus(s, g).count, g.count);
  }
  assert.equal(assistantGroupStatus({ ...system, usagePeriods: { ...settings, scene: "forcedNew" } }, g).review, true);
  assert.equal(assistantGroupStatus(system, { ...g, count: 1.5 }).review, true);
  assert.equal(assistantGroupStatus(system, { ...g, expiresAtSceneSequence: 1 }).review, true);
  assert.equal(assistantGroupStatus({ ...system, usagePeriods: { ...settings, sceneSequence: "1" } }, g).review, true);
  const s = { ...system, actionDice: { max: 99 } };
  assert.equal(assistantGroupStatus(s, g).count, g.count);
});
test("Faculty and Pit Crew withdraw the whole group on Damage save/Morale/critical injury; police use strict rounded-half vitality and one-wound thresholds", () => {
  for (const id of ["faculty", "pitCrew"]) {
    const { system } = compute(id),
      g = group(system, id);
    for (const event of ["failedDamageSave", "failedMorale", "criticalInjury"]) {
      const next = assistantWithdrawalPlan(system, g, { event, confirmed: true });
      assert.equal(next.status, "withdrawn");
      assert.equal(assistantGroupStatus(system, next).active, false);
    }
    assert.throws(
      () => assistantWithdrawalPlan(system, g, { event: "woundLoss", confirmed: true, woundsLost: 1 }),
      /stated/
    );
  }
  const { system } = compute("friendsOnForce"),
    g = group(system, "friendsOnForce");
  for (let maximum = 1; maximum <= 60; maximum++) {
    const half = Math.floor(maximum / 2);
    assert.throws(
      () =>
        assistantWithdrawalPlan(system, g, {
          event: "vitalityLoss",
          confirmed: true,
          maxVitality: maximum,
          vitalityLost: half
        }),
      /more than/
    );
    assert.equal(
      assistantWithdrawalPlan(system, g, {
        event: "vitalityLoss",
        confirmed: true,
        maxVitality: maximum,
        vitalityLost: half + 1
      }).status,
      "withdrawn"
    );
  }
  for (const event of ["failedMorale", "criticalInjury"])
    assert.equal(assistantWithdrawalPlan(system, g, { event, confirmed: true }).status, "withdrawn");
  assert.throws(() => assistantWithdrawalPlan(system, g, { event: "failedDamageSave", confirmed: true }), /stated/);
  assert.throws(
    () => assistantWithdrawalPlan(system, g, { event: "woundLoss", confirmed: true, woundsLost: 0 }),
    /at least/
  );
  assert.equal(
    assistantWithdrawalPlan(system, g, { event: "woundLoss", confirmed: true, woundsLost: 1 }).status,
    "withdrawn"
  );
  assert.throws(() => assistantWithdrawalPlan(system, g, { event: "failedMorale", confirmed: "true" }), /Confirm/);
});
let mission = "m",
  scene = "scene0",
  sequence = 0,
  idSeq = 0,
  failPost = false,
  failGroupAt = 0,
  groupWrites = 0,
  postHook = null,
  posts = [],
  warnings = [];
globalThis.Actor = class {
  constructor(id = "faculty") {
    this.uuid = "Actor.qa";
    this.type = "agent";
    this.isOwner = true;
    const b = build(id);
    this.items = b.items;
    this.system = b.system;
    this.derive();
  }
  derive() {
    this.system.usagePeriods = { ...settings, mission, scene, sceneSequence: sequence };
    computeAgent(this.system, this.items, cfg);
  }
  async update(p) {
    if (p["system.assistantGroups"]) {
      groupWrites++;
      if (groupWrites === failGroupAt) throw Error("group write failed");
      this.system.assistantGroups = structuredClone(p["system.assistantGroups"]);
    }
    for (const [path, value] of Object.entries(p)) {
      if (path === "system.assistantGroups") continue;
      const ks = path.replace(/^system\./, "").split(".");
      let o = this.system;
      for (const k of ks.slice(0, -1)) o = o[k] ??= {};
      const k = ks.at(-1);
      if (k.startsWith("-=")) delete o[k.slice(2)];
      else o[k] = structuredClone(value);
    }
    this.derive();
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.foundry = {
  utils: { escapeHTML: s => String(s), deepClone: structuredClone, randomID: () => `group${++idSeq}` },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.game = {
  user: { isGM: true },
  settings: { get: () => ({ ...settings, mission, scene, sceneSequence: sequence }) },
  combat: null
};
globalThis.ui = {
  notifications: {
    warn: s => {
      warnings.push(s);
      return null;
    }
  }
};
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  async create(d) {
    if (failPost) throw Error("post failed");
    postHook?.();
    posts.push(d);
    return d;
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
function reset(id = "faculty") {
  mission = "m";
  scene = "scene0";
  sequence = 0;
  idSeq = 0;
  failPost = false;
  failGroupAt = 0;
  groupWrites = 0;
  postHook = null;
  posts = [];
  warnings = [];
  return new SpycraftActor(id);
}
test("every actor workflow records the correct group once per mission at zero dice and withdrawal neither refunds uses nor removes other groups", async () => {
  for (const id of Object.keys(ASSISTANT_SOURCES)) {
    const a = reset(id),
      slots = a.system.feats.any.spent,
      g = await a.summonClassAssistants(id, options);
    assert.equal(g.count, a.system.actionDice.max);
    assert.equal(a.system.resourceUses[id].used, 1);
    assert.equal(a.system.actionDice.value, 0);
    assert.equal(a.system.feats.any.spent, slots);
    assert.equal(await a.summonClassAssistants(id, options), null);
    mission = "new";
    a.derive();
    await a.summonClassAssistants(id, options);
    assert.equal(a.system.assistantGroups.length, 2);
    await a.withdrawClassAssistants(g.id, { event: "failedMorale", confirmed: true });
    assert.equal(a.system.assistantGroupStatuses.filter(g => g.active).length, 1);
    assert.equal(a.system.resourceUses[id].used, 1);
    await assert.rejects(
      a.withdrawClassAssistants(a.system.assistantGroups[1].id, { event: "failedMorale", confirmed: false }),
      /Confirm/
    );
  }
});
test("cancelled/invalid claims, creation/post failures and source/period changes cannot leave a partial group or spent claim", async () => {
  let a = reset();
  assert.equal(await a.summonClassAssistants("faculty"), null);
  await assert.rejects(a.summonClassAssistants("faculty", { ...options, population: 9999 }));
  assert.equal(a.system.resourceUses.faculty, undefined);
  failGroupAt = 1;
  await assert.rejects(a.summonClassAssistants("faculty", options), /group write/);
  assert.equal(a.system.assistantGroups.length, 0);
  assert.equal(a.system.resourceUses.faculty, undefined);
  failGroupAt = 0;
  failPost = true;
  await assert.rejects(a.summonClassAssistants("faculty", options), /post failed/);
  assert.equal(a.system.assistantGroups.length, 0);
  assert.equal(a.system.resourceUses.faculty, undefined);
  a = reset();
  postHook = () => {
    scene = "changed";
    sequence++;
    a.derive();
  };
  await assert.rejects(a.summonClassAssistants("faculty", options), /period changed/);
  assert.equal(a.system.assistantGroups.length, 0);
  assert.equal(a.system.resourceUses.faculty, undefined);
});
test("cleanup failure retains a recorded group/use, concurrent final claims cannot duplicate it and failed withdrawal posting restores active history", async () => {
  let a = reset();
  failPost = true;
  failGroupAt = 2;
  assert.ok(await a.summonClassAssistants("faculty", options));
  assert.equal(a.system.assistantGroups.length, 1);
  assert.equal(a.system.resourceUses.faculty.used, 1);
  assert.match(warnings.at(-1), /use remains spent/);
  a = reset();
  const results = await Promise.all([
    a.summonClassAssistants("faculty", options),
    a.summonClassAssistants("faculty", options)
  ]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(a.system.assistantGroups.length, 1);
  failPost = true;
  await assert.rejects(
    a.withdrawClassAssistants(a.system.assistantGroups[0].id, { event: "criticalInjury", confirmed: true }),
    /post failed/
  );
  assert.equal(a.system.assistantGroupStatuses[0].active, true);
  assert.equal(a.system.resourceUses.faculty.used, 1);
  sequence = 2;
  scene = "end";
  a.derive();
  assert.equal(
    await a.withdrawClassAssistants(a.system.assistantGroups[0].id, { event: "criticalInjury", confirmed: true }),
    false
  );
});
