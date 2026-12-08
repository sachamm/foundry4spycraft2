import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  mentalLeapSource,
  mentalLeapRecord,
  mentalLeapElapsed,
  endMentalLeapPlan,
  detachMentalLeapPlan,
  mentalLeapState,
  mentalLeapFatigueEvent,
  mentalLeapRecoveryPlan
} from "../module/rules/mental-leap.mjs";
import { isolatedClassAbilityCalculation as computeAgent } from "./lib/class-ability-fixture.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";
const bare = (level = 9) => ({
    classLevels: { schemer: level },
    worldTime: 0,
    actionDice: { max: 5, value: 0 },
    usagePeriods: { session: "s" },
    mentalLeaps: []
  }),
  combat = { id: "combat", started: true, round: 1, turn: 1, combatantId: "own", ownTurnIndex: 1 },
  record = (s = bare(), ability = "int", id = "one", c = null) => mentalLeapRecord(s, { id, ability, combat: c });
test("all Schemer source limits and three attributes freeze starting dice and ten-round duration independently of current dice/session changes", () => {
  for (let level = 0; level <= 11; level++) {
    const s = bare(level),
      source = mentalLeapSource(s);
    assert.equal(source?.limit ?? 0, level < 1 || level > 10 ? 0 : level < 5 ? 1 : level < 9 ? 2 : 3);
    if (source)
      for (const ability of ["dex", "int", "wis"]) {
        const r = record(s, ability, ability);
        s.mentalLeaps = [r];
        const active = mentalLeapState(s);
        assert.equal(active.bonuses[ability], 5);
        assert.equal(active.rows[0].remainingSeconds, 60);
        assert.equal(
          mentalLeapState({ ...s, actionDice: { max: 99, value: 0 }, usagePeriods: { session: "new" } }).bonuses[
            ability
          ],
          5
        );
      }
  }
  assert.throws(() => record(bare(), "str"), /Dexterity/);
  assert.throws(() => record({ ...bare(), worldTime: NaN }), /clock/);
  assert.throws(() => record(bare(), "int", "one", { ...combat, turn: 0 }), /initiative/);
});
test("losing expert qualification blocks new Mental Leaps while an activated effect and its consequences finish normally", () => {
  const s = bare(),
    r = record(s);
  const suspended = { ...s, activeClassLevels: { schemer: 0 }, mentalLeaps: [r], worldTime: 30 };
  assert.equal(mentalLeapSource(suspended), null);
  assert.throws(() => mentalLeapRecord(suspended, { id: "new", ability: "wis" }), /Mental Leap|Schemer|qualified/);
  assert.equal(mentalLeapState(suspended).bonuses.int, 5);
  assert.equal(mentalLeapState({ ...suspended, worldTime: 60 }).exhausted, true);
  assert.equal(mentalLeapState({ ...suspended, worldTime: 179 }).exhausted, true);
  assert.equal(mentalLeapState({ ...suspended, worldTime: 180 }).exhausted, false);
});

test("full duration expires at own initiative, then twenty exhausted rounds; combat handoff preserves completed round time and out-of-combat time advances normally", () => {
  const s = bare(),
    r = record(s, "int", "one", combat);
  s.mentalLeaps = [r];
  const before = { ...s, worldTime: 60, mentalLeapCombats: { combat: { ...combat, round: 11, turn: 0 } } },
    due = { ...before, mentalLeapCombats: { combat: { ...combat, round: 11, turn: 1 } } };
  assert.equal(mentalLeapState(before).rows[0].phase, "boost");
  assert.equal(mentalLeapState(due).rows[0].phase, "exhausted");
  assert.equal(
    mentalLeapState({ ...s, worldTime: 180, mentalLeapCombats: { combat: { ...combat, round: 31, turn: 0 } } })
      .exhausted,
    true
  );
  assert.equal(
    mentalLeapState({ ...s, worldTime: 180, mentalLeapCombats: { combat: { ...combat, round: 31, turn: 1 } } })
      .exhausted,
    false
  );
  const handoff = detachMentalLeapPlan(before, r, before.mentalLeapCombats.combat);
  assert.equal(handoff.detached.elapsed, 54);
  assert.equal(mentalLeapElapsed({ ...before, worldTime: 66, mentalLeapCombats: {} }, handoff), 60);
  assert.equal(mentalLeapState({ ...s, worldTime: 66, mentalLeaps: [handoff] }).exhausted, true);
});
test("the same-initiative user ruling gives two exhausted rounds; all later early ends use twice the rounded active rounds and enforce free action/own initiative", () => {
  for (const seconds of [0, 0.5, 6, 12, 18, 54, 59]) {
    const s = { ...bare(), worldTime: seconds },
      r = record(bare()),
      ended = endMentalLeapPlan(s, r, { freeActionConfirmed: true }),
      rounds = Math.max(1, Math.ceil(seconds / 6));
    assert.equal(ended.ended.rounds, rounds);
    assert.equal(mentalLeapState({ ...s, mentalLeaps: [ended] }).exhausted, true);
    assert.equal(mentalLeapState({ ...s, worldTime: seconds + 12 * rounds, mentalLeaps: [ended] }).exhausted, false);
  }
  assert.throws(() => endMentalLeapPlan(bare(), record(), { freeActionConfirmed: "true" }), /free action/);
  assert.throws(
    () => endMentalLeapPlan(bare(), record(), { freeActionConfirmed: true, combat: { ...combat, turn: 0 } }),
    /initiative/
  );
  assert.throws(
    () => endMentalLeapPlan({ ...bare(), worldTime: 60 }, record(), { freeActionConfirmed: true }),
    /no longer/
  );
});
test("unnamed active bonuses stack while exhaustion penalties apply once; overlapping exhaustion persists as unconscious after both short effects finish until confirmed sleep recovery", () => {
  let s = bare();
  s.mentalLeaps = [record(s, "int", "one"), record(s, "int", "two")];
  assert.equal(mentalLeapState(s).bonuses.int, 10);
  const end = s.mentalLeaps.map(r => endMentalLeapPlan(s, r, { freeActionConfirmed: true }));
  s = { ...s, mentalLeaps: end };
  let p = mentalLeapState(s);
  assert.equal(p.bonuses.str, -6);
  assert.equal(p.bonuses.dex, -6);
  assert.equal(p.unconscious, true);
  s.worldTime = 20;
  assert.equal(mentalLeapState(s).exhausted, false);
  assert.equal(mentalLeapState(s).unconscious, true);
  assert.throws(
    () => mentalLeapRecoveryPlan(s, { requiredHours: 2, completedHours: 2, fullSleepConfirmed: true }),
    /clock/
  );
  s.worldTime = 7200;
  const recovery = mentalLeapRecoveryPlan(s, { requiredHours: 2, completedHours: 2, fullSleepConfirmed: true });
  assert.equal(mentalLeapState({ ...s, mentalLeapRecovery: recovery }).unconscious, false);
  assert.equal(mentalLeapState({ ...s, mentalLeapRecovery: { ...recovery, at: 7201 } }).unconscious, true);
});
test("additional GC-confirmed fatigue while exhausted records unconsciousness, manual conditions get exact non-stacking attribute/speed/run/save scope, invalid history is flagged", () => {
  let s = bare();
  s.mentalLeaps = [endMentalLeapPlan(s, record(), { freeActionConfirmed: true })];
  const e = mentalLeapFatigueEvent(s, { id: "fatigue", confirmed: true });
  assert.equal(mentalLeapState({ ...s, mentalLeapFatigueEvents: [e] }).unconscious, true);
  assert.throws(() => mentalLeapFatigueEvent(s, { id: "f", confirmed: false }), /Confirm/);
  assert.throws(() => mentalLeapFatigueEvent({ ...s, worldTime: 12 }, { id: "f", confirmed: true }), /exhausted/);
  let p = mentalLeapState({ ...bare(), conditionContext: { fatigued: true } });
  assert.equal(p.bonuses.dex, -2);
  assert.equal(p.fatigueSaveBonus, 6);
  assert.equal(p.exhaustionSaveBonus, 0);
  p = mentalLeapState({ ...bare(), conditionContext: { fatigued: true, exhausted: true } });
  assert.equal(p.bonuses.dex, -6);
  assert.equal(p.exhaustionSaveBonus, 6);
  assert.equal(p.canRun, false);
  for (const bad of [
    { ...record(), bonus: 0 },
    { ...record(), ability: "cha" },
    { ...record(), startedAt: Infinity }
  ])
    assert.equal(mentalLeapState({ ...bare(), mentalLeaps: [bad] }).warnings.length, 1);
  assert.equal(mentalLeapState({ ...bare(), mentalLeaps: [record(), record()] }).warnings.length, 1);
});
const defs = JSON.parse(readFileSync(new URL("../src/data/classes.json", import.meta.url))),
  feats = JSON.parse(readFileSync(new URL("../src/data/feats.json", import.meta.url))),
  ci = key => {
    const c = defs.find(c => c.key === key);
    return { id: key, name: c.name, type: "class", system: { ...c, identifier: key, vitalityDie: c.vitality } };
  },
  source = () => ({
    worldTime: 0,
    actorUuid: "Actor.qa",
    usagePeriods: { session: "s" },
    abilities: Object.fromEntries(
      Object.entries({ str: 12, dex: 13, con: 14, int: 15, wis: 12, cha: 11 }).map(([k, base]) => [k, { base }])
    ),
    progression: [
      ...Array.from({ length: 4 }, () => ({ classId: "soldier", vitality: 6, skills: {} })),
      ...Array.from({ length: 9 }, () => ({ classId: "schemer", vitality: 6, skills: {} }))
    ],
    actionDice: { value: 0 },
    mentalLeaps: [],
    mentalLeapFatigueEvents: []
  }),
  baseItems = () => [
    ci("soldier"),
    ci("schemer"),
    {
      id: "swim",
      name: "I Can Swim",
      type: "feat",
      system: { ...feats.find(f => f.name === "I Can Swim"), tree: "advancedSkill", acquiredAtLevel: 1 }
    }
  ];
test("full engine propagates temporary INT/DEX/WIS and exhaustion to derived statistics without rewriting SP/focus histories, health or dice", () => {
  const is = baseItems(),
    base = computeAgent(source(), is, cfg),
    r = record(base),
    s = source();
  s.mentalLeaps = [r];
  let active = computeAgent(s, is, cfg);
  assert.equal(active.abilities.int.value, base.abilities.int.value + base.actionDice.max);
  assert.equal(active.knowledge, base.knowledge + 3);
  assert.deepEqual(
    active.skillPoints.map(p => p.available),
    base.skillPoints.map(p => p.available)
  );
  assert.equal(active.focusPicks.generic.available, base.focusPicks.generic.available);
  s.worldTime = 60;
  active = computeAgent(s, is, cfg);
  assert.equal(active.abilities.str.value, base.abilities.str.value - 6);
  assert.equal(active.abilities.dex.value, base.abilities.dex.value - 6);
  assert.equal(active.speed, Math.floor(base.speed / 2));
  assert.equal(active.canRun, false);
  assert.equal(active.actionDice.value, 0);
  s.worldTime = 180;
  assert.equal(computeAgent(s, is, cfg).speed, base.speed);
});
let rollCalls = [],
  sleepRoll = 5,
  now = 0,
  session = "s",
  seq = 0,
  failPost = false,
  failWriteAt = 0,
  writes = 0,
  posts = [],
  warnings = [],
  hook = null;
globalThis.Actor = class {
  constructor() {
    this.uuid = "Actor.qa";
    this.type = "agent";
    this.isOwner = true;
    this.items = baseItems();
    this.system = source();
    this.derive();
  }
  derive() {
    this.system.worldTime = now;
    this.system.usagePeriods = { session };
    computeAgent(this.system, this.items, cfg);
  }
  async update(p) {
    if (Object.hasOwn(p, "system.mentalLeaps")) {
      writes++;
      if (writes === failWriteAt) throw Error("write failed");
    }
    for (const [path, value] of Object.entries(p)) {
      const ks = path.replace(/^system\./, "").split(".");
      let o = this.system;
      for (const k of ks.slice(0, -1)) o = o[k] ??= {};
      const k = ks.at(-1);
      if (k.startsWith("-=")) delete o[k.slice(2)];
      else o[k] = structuredClone(value);
    }
    this.derive();
    hook?.(this);
    return this;
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
globalThis.foundry = {
  utils: { escapeHTML: s => String(s), deepClone: structuredClone, randomID: () => `record${++seq}` },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.game = {
  user: { isGM: true },
  settings: { get: () => ({ session }) },
  time: {
    get worldTime() {
      return now;
    }
  },
  combat: null,
  i18n: { localize: s => s }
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
    posts.push(d);
    return d;
  }
};
globalThis.Roll = class {
  constructor(formula) {
    this.formula = formula;
  }
  async evaluate() {
    rollCalls.push(this.formula);
    this.total = sleepRoll;
    return this;
  }
  async toMessage(data) {
    return ChatMessage.create(data);
  }
};
const { SpycraftActor } = await import("../module/documents/actor.mjs");
await import("../module/apps/actor-prompts/index.mjs");
function reset() {
  rollCalls = [];
  sleepRoll = 5;
  now = 0;
  session = "s";
  seq = 0;
  failPost = false;
  failWriteAt = 0;
  writes = 0;
  posts = [];
  warnings = [];
  hook = null;
  game.combat = null;
  return new SpycraftActor();
}
const activate = ability => ({ ability, confirmed: true });
test("actor grants use exact session allowance without dice/XP, cancellation and bad choices are free, deletion never refunds and concurrent final claims cannot duplicate", async () => {
  const a = reset();
  assert.equal(await a.activateMentalLeap(), null);
  assert.equal(await a.activateMentalLeap({ ability: "int", confirmed: "true" }), false);
  await assert.rejects(a.activateMentalLeap(activate("str")), /Dexterity/);
  assert.equal(a.system.resourceUses.mentalLeap, undefined);
  await a.activateMentalLeap(activate("int"));
  await a.activateMentalLeap(activate("dex"));
  const result = await Promise.all([a.activateMentalLeap(activate("wis")), a.activateMentalLeap(activate("int"))]);
  assert.equal(result.filter(Boolean).length, 1);
  assert.equal(a.system.mentalLeaps.length, 3);
  assert.equal(a.system.resourceUses.mentalLeap.used, 3);
  assert.equal(a.system.actionDice.value, 0);
  await a.update({ "system.mentalLeaps": [] });
  assert.equal(await a.activateMentalLeap(activate("int")), null);
  session = "new";
  a.derive();
  assert.ok(await a.activateMentalLeap(activate("int")));
  assert.equal(a.system.resourceUses.mentalLeap.used, 1);
});
test("same-initiative early end, repeat-exhaustion unconsciousness and GC-confirmed rolled full-hour sleep recovery execute without premature or silent awakening", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  assert.equal(a.system.mentalLeapState.rows[0].exhaustionRounds, 2);
  await a.recordFatigueEscalation({ confirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, true);
  assert.equal(a.system.speed, 0);
  await assert.rejects(a.activateMentalLeap(activate("dex")), /cannot currently/);
  await a.startMentalLeapSleep({ confirmed: true });
  assert.equal(a.system.mentalLeapSleep.requiredHours, 5);
  await assert.rejects(a.completeMentalLeapSleep({ fullSleepConfirmed: true }), /due time/);
  now = 5 * 3600;
  a.derive();
  assert.equal(a.system.mentalLeapState.unconscious, true);
  await a.completeMentalLeapSleep({ fullSleepConfirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, false);
  assert.equal(a.system.mentalLeapRecovery.requiredHours, 5);
  assert.equal(a.system.actionDice.value, 0);
});
test("failed grants and early-end posting restore state/use, cleanup failures keep the effect/use and source/session changes reject stale claims", async () => {
  let a = reset();
  failPost = true;
  await assert.rejects(a.activateMentalLeap(activate("int")), /post failed/);
  assert.equal(a.system.mentalLeaps.length, 0);
  assert.equal(a.system.resourceUses.mentalLeap, undefined);
  a = reset();
  const r = await a.activateMentalLeap(activate("int"));
  failPost = true;
  await assert.rejects(a.endMentalLeap({ id: r.id, freeActionConfirmed: true }), /post failed/);
  assert.equal(a.system.mentalLeaps[0].ended, undefined);
  assert.equal(a.system.resourceUses.mentalLeap.used, 1);
  a = reset();
  failPost = true;
  failWriteAt = 2;
  assert.ok(await a.activateMentalLeap(activate("int")));
  assert.equal(a.system.resourceUses.mentalLeap.used, 1);
  assert.match(warnings.at(-1), /use remains spent/);
  a = reset();
  hook = actor => {
    if (actor.system.mentalLeaps.length) {
      session = "changed";
      actor.derive();
    }
  };
  await assert.rejects(a.activateMentalLeap(activate("int")), /session changed/);
  assert.equal(a.system.mentalLeaps.length, 0);
});
test("current temporary INT qualifies live prerequisite checks but never rewrites earned pools or the permanent INT snapshot on advancement", async () => {
  const a = reset(),
    rank = {},
    progression = a.system.progression.map((p, i) => {
      let left = a.system.skillPoints[i].available,
        skills = {};
      for (const key of a.system.skillPoints[i].classSkills) {
        const n = Math.min(left, Math.max(0, i + 4 - (rank[key] ?? 0)));
        if (n) {
          skills[key] = n;
          rank[key] = (rank[key] ?? 0) + n;
          left -= n;
        }
        if (!left) break;
      }
      assert.equal(left, 0, "allocation " + i);
      return { ...p, skills };
    });
  await a.update({ "system.progression": progression });
  const points = a.system.skillPoints.map(p => p.available),
    focus = a.system.focusPicks.generic.available;
  await a.activateMentalLeap(activate("int"));
  assert.deepEqual(
    a.system.skillPoints.map(p => p.available),
    points
  );
  assert.equal(a.system.focusPicks.generic.available, focus);
  assert.equal(a.checkPrerequisites({ type: "ability", key: "int", min: 20 }, { classEntry: true }).ok, true);
  a.syncGrantedFeats = async () => {};
  await a.update({ "system.xp": 1000000 });
  await a.addClassLevel(
    a.items.find(i => i.id === "schemer"),
    { promptVitality: false }
  );
  assert.equal(a.system.progression.at(-1).intelligenceModifier, 2);
  assert.equal(a.system.abilities.int.value, 20);
});
test("save bonuses distinguish fatigue from exhaustion and do not leak into unrelated saves; inactive/fresh clock and off-turn rules remain strict", async () => {
  const a = reset();
  a.rollCheck = async (formula, data, options) => ({ formula, data, options });
  a.system.conditionContext = { fatigued: true };
  a.derive();
  const base = a.system.saves.fort.total;
  assert.equal((await a.rollSave("fort", { fatigueCondition: "fatigue" })).data.total, base + 6);
  assert.equal((await a.rollSave("fort", { fatigueCondition: "exhaustion" })).data.total, base);
  assert.equal((await a.rollSave("fort")).data.total, base);
  a.system.conditionContext = { exhausted: true };
  a.derive();
  assert.equal(
    (await a.rollSave("fort", { fatigueCondition: "exhaustion" })).data.total,
    a.system.saves.fort.total + 6
  );
  a.system.conditionContext = {};
  a.derive();
  const turns = [
    { id: "other", actor: { uuid: "Actor.other" } },
    { id: "own", actor: a }
  ];
  game.combat = { id: "combat", started: true, round: 1, turn: 0, turns, combatants: turns };
  await assert.rejects(a.activateMentalLeap(activate("int")), /initiative/);
  game.combat.turn = 1;
  const r = await a.activateMentalLeap(activate("int"));
  game.combat.turn = 0;
  await assert.rejects(a.endMentalLeap({ id: r.id, freeActionConfirmed: true }), /initiative/);
  now = 6;
  game.combat.round = 2;
  await a.detachMentalLeapCombat(game.combat);
  assert.equal(a.system.mentalLeaps[0].detached.elapsed, 0);
  game.combat = null;
  now = 12;
  a.derive();
  assert.equal(a.system.mentalLeapState.rows[0].elapsed, 6);
});

test("restarting sleep cannot fish for another 2d4 requirement and a later shorter condition cannot erase an existing longer duration", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  await a.recordFatigueEscalation({ confirmed: true });
  await a.startMentalLeapSleep({ confirmed: true });
  await a.startMentalLeapSleep({ confirmed: true });
  assert.deepEqual(rollCalls, ["2d4"]);
  assert.equal(a.system.mentalLeapSleep.requiredHours, 5);
  now = 1;
  a.derive();
  await a.recordFatigueEscalation({ confirmed: true });
  sleepRoll = 2;
  await a.startMentalLeapSleep({ confirmed: true });
  assert.deepEqual(rollCalls, ["2d4", "2d4"]);
  assert.equal(a.system.mentalLeapSleep.requiredHours, 2);
  assert.equal(a.system.mentalLeapSleep.dueAt, 18000);
  now = 7201;
  a.derive();
  await assert.rejects(a.completeMentalLeapSleep({ fullSleepConfirmed: true }), /due time/);
  now = 18000;
  a.derive();
  await a.completeMentalLeapSleep({ fullSleepConfirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, false);
});

test("unconsciousness prevents voluntary early-ending of another active bonus while its automatic duration and involuntary saves remain available", async () => {
  const a = reset(),
    one = await a.activateMentalLeap(activate("int")),
    two = await a.activateMentalLeap(activate("dex"));
  await a.endMentalLeap({ id: one.id, freeActionConfirmed: true });
  await a.recordFatigueEscalation({ confirmed: true });
  await assert.rejects(a.endMentalLeap({ id: two.id, freeActionConfirmed: true }), /no actions/);
  assert.equal(a.system.mentalLeaps.find(r => r.id === two.id).ended, undefined);
  now = 60;
  a.derive();
  assert.equal(a.system.mentalLeapState.rows.find(r => r.id === two.id).phase, "exhausted");
});

test("a completed recovery cannot erase a new unconsciousness event at the same game-clock time", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  await a.recordFatigueEscalation({ confirmed: true });
  await a.startMentalLeapSleep({ confirmed: true });
  now = 5 * 3600;
  a.derive();
  await a.completeMentalLeapSleep({ fullSleepConfirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, false);
  a.system.conditionContext = { exhausted: true };
  a.derive();
  await a.recordFatigueEscalation({ confirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, true);
  assert.equal(a.system.mentalLeapState.latestUnconsciousAt, now);
  assert.equal(a.system.mentalLeapState.recoveryAvailable, true);
});
test("recovery data clears only causes old enough for the full rolled hours; a newer cause survives an older otherwise valid recovery receipt", () => {
  const s = bare();
  s.worldTime = 7200;
  s.conditionContext = { exhausted: true };
  const reason = "Fatigued or exhausted again while already exhausted: unconscious.";
  s.mentalLeapFatigueEvents = [
    { id: "old", at: 0, reason },
    { id: "recent", at: 7100, reason }
  ];
  s.mentalLeapRecovery = { confirmed: true, at: 7200, requiredHours: 2, completedHours: 2, resolvedFrom: 0 };
  const p = mentalLeapState(s);
  assert.equal(p.unconscious, true);
  assert.equal(p.unconsciousSince, 7100);
  assert.equal(p.latestUnconsciousAt, 7100);
});

test("new unconsciousness causes at the same pending-sleep timestamp receive distinct frozen rolls and cannot use the old completion snapshot", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  await a.recordFatigueEscalation({ confirmed: true });
  await a.startMentalLeapSleep({ confirmed: true });
  const first = a.system.mentalLeapSleep;
  await a.recordFatigueEscalation({ confirmed: true });
  assert.equal(a.system.mentalLeapState.unconsciousCauses.length, 2);
  now = 5 * 3600;
  a.derive();
  await assert.rejects(a.completeMentalLeapSleep({ fullSleepConfirmed: true }), /causes/);
  now = 0;
  a.derive();
  sleepRoll = 2;
  await a.startMentalLeapSleep({ confirmed: true });
  assert.equal(a.system.mentalLeapSleep.requirements.length, 2);
  assert.equal(a.system.mentalLeapSleep.requirements[0].requiredHours, first.requiredHours);
  assert.equal(a.system.mentalLeapSleep.requiredHours, 2);
  assert.equal(a.system.mentalLeapSleep.dueAt, 18000);
  assert.deepEqual(rollCalls, ["2d4", "2d4"]);
  await a.startMentalLeapSleep({ confirmed: true });
  assert.deepEqual(rollCalls, ["2d4", "2d4"]);
  now = 18000;
  a.derive();
  await a.completeMentalLeapSleep({ fullSleepConfirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, false);
  assert.equal(a.system.mentalLeapRecovery.causeKeys.length, 2);
});
test("several applicable causes existing before sleep tracking each receive a real roll, and only the recorded covered causes recover", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  for (let i = 0; i < 3; i++) await a.recordFatigueEscalation({ confirmed: true });
  await a.startMentalLeapSleep({ confirmed: true });
  assert.deepEqual(rollCalls, ["2d4", "2d4", "2d4"]);
  assert.equal(a.system.mentalLeapSleep.requirements.length, 3);
  now = 18000;
  a.derive();
  await a.completeMentalLeapSleep({ fullSleepConfirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, false);
  a.system.conditionContext = { exhausted: true };
  a.derive();
  await a.recordFatigueEscalation({ confirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, true);
  assert.equal(a.system.mentalLeapState.unconsciousCauses.length, 1);
});
test("the GC may ignore a repeated cause for susceptibility while preserving the first frozen requirement and cannot discard a previously rolled requirement", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  await a.recordFatigueEscalation({ confirmed: true });
  await a.startMentalLeapSleep({ confirmed: true });
  const firstKey = a.system.mentalLeapState.unconsciousCauses[0].key;
  now = 17999;
  a.derive();
  a.system.conditionContext = { exhausted: true };
  a.derive();
  await a.recordFatigueEscalation({ confirmed: true });
  const newKey = a.system.mentalLeapState.unconsciousCauses.find(c => c.key !== firstKey).key;
  await a.startMentalLeapSleep({ confirmed: true, ignoredCauseKeys: [newKey] });
  assert.equal(a.system.mentalLeapSleep.dueAt, 18000);
  assert.deepEqual(rollCalls, ["2d4"]);
  await assert.rejects(a.startMentalLeapSleep({ confirmed: true, ignoredCauseKeys: [firstKey] }), /new cause/);
  now = 18000;
  a.derive();
  await a.completeMentalLeapSleep({ fullSleepConfirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, false);
});
test("legacy pending sleep requires an explicit source review, retains its original roll and deadline, and gains cause provenance without a new roll", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  await a.recordFatigueEscalation({ confirmed: true });
  a.system.mentalLeapSleep = {
    at: 0,
    requiredHours: 5,
    previousDueAt: null,
    dueAt: 18000,
    latestOnset: 0,
    completedAt: null
  };
  now = 18000;
  a.derive();
  await assert.rejects(a.completeMentalLeapSleep({ fullSleepConfirmed: true }), /unreviewed/);
  await a.startMentalLeapSleep({ confirmed: true, reviewLegacyNoNewCause: true });
  assert.deepEqual(rollCalls, []);
  assert.equal(a.system.mentalLeapSleep.at, 0);
  assert.equal(a.system.mentalLeapSleep.dueAt, 18000);
  assert.equal(a.system.mentalLeapSleep.reviewedLegacyNoNewCause, true);
  await a.completeMentalLeapSleep({ fullSleepConfirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, false);
});
test("restarting a current period moves its clock without rerolling; malformed per-cause histories cannot invent an early recovery", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  await a.recordFatigueEscalation({ confirmed: true });
  await a.startMentalLeapSleep({ confirmed: true });
  now = 100;
  a.derive();
  await a.startMentalLeapSleep({ confirmed: true });
  assert.equal(a.system.mentalLeapSleep.at, 0);
  await a.startMentalLeapSleep({ confirmed: true, restart: true });
  assert.equal(a.system.mentalLeapSleep.at, 100);
  assert.equal(a.system.mentalLeapSleep.dueAt, 18100);
  assert.deepEqual(rollCalls, ["2d4"]);
  const saved = structuredClone(a.system.mentalLeapSleep);
  for (const patch of [
    { causeKeys: [] },
    { requirements: [] },
    { requirements: [{ ...saved.requirements[0], dueAt: 1 }] },
    { currentCauseKeys: ["missing"] },
    { ignoredCauseKeys: ["unknown"] }
  ]) {
    a.system.mentalLeapSleep = { ...saved, ...patch };
    now = 20000;
    a.derive();
    await assert.rejects(a.completeMentalLeapSleep({ fullSleepConfirmed: true }));
  }
  a.system.mentalLeapSleep = saved;
  now = 18100;
  a.derive();
  await a.completeMentalLeapSleep({ fullSleepConfirmed: true });
  assert.equal(a.system.mentalLeapState.unconscious, false);
});
test("simultaneous automatic exhaustion from three Mental Leaps creates one new cause per later exhaustion, not one per overlapping pair", async () => {
  const a = reset();
  for (const ability of ["dex", "int", "wis"]) await a.activateMentalLeap(activate(ability));
  now = 60;
  a.derive();
  assert.equal(a.system.mentalLeapState.unconsciousCauses.length, 2);
  assert.equal(new Set(a.system.mentalLeapState.unconsciousCauses.map(c => c.key)).size, 2);
  await a.startMentalLeapSleep({ confirmed: true });
  assert.deepEqual(rollCalls, ["2d4", "2d4"]);
  assert.equal(a.system.mentalLeapSleep.requirements.length, 2);
});
test("concurrent confirmations freeze a cause once, and the GC cannot ignore every first cause to remove its required sleep", async () => {
  const a = reset(),
    r = await a.activateMentalLeap(activate("int"));
  await a.endMentalLeap({ id: r.id, freeActionConfirmed: true });
  await a.recordFatigueEscalation({ confirmed: true });
  const key = a.system.mentalLeapState.unconsciousCauses[0].key;
  await assert.rejects(a.startMentalLeapSleep({ confirmed: true, ignoredCauseKeys: [key] }), /At least one/);
  assert.deepEqual(rollCalls, []);
  await Promise.all([a.startMentalLeapSleep({ confirmed: true }), a.startMentalLeapSleep({ confirmed: true })]);
  assert.deepEqual(rollCalls, ["2d4"]);
  assert.equal(a.system.mentalLeapSleep.requirements.length, 1);
});
