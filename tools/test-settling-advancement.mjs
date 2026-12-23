// Settling, downtime and advancement on the agent sheet (docs/design/player-experience.md 8.1 to 8.3).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  REQUEST_TTL_MS,
  pendingReportsOf,
  projectedReports,
  reportChanges,
  reportKey,
  requestExpiresIn,
  settleControlState
} from "../module/apps/gc/missions/plans/pending-reports.mjs";
import { advancementPlan, pendingVitalityLevels } from "../module/rules/advancement.mjs";
import { ActorProgression } from "../module/documents/actor/progression.mjs";
import { advancementCues } from "../module/sheets/advancement-cues.mjs";
import { REPO_ROOT } from "./bench/fixtures.mjs";
import { registerActorPrompts, registeredActorPrompt } from "../module/documents/actor/prompts.mjs";
import "../module/apps/actor-prompts/index.mjs";
import { computeAgent } from "../module/rules/engine.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";

/* -------------------------------------------- */
/*  Pending mission reports                      */
/* -------------------------------------------- */

const ended = (more = {}) => ({
  state: "ended",
  periodKey: "p1",
  team: ["a1", "a2"],
  reportPosted: true,
  playedOrder: 1,
  ...more
});
const mission = (journalId, record, more = {}) => ({ journalId, name: `Mission ${journalId}`, record, ...more });
const agent = (id, rewards = {}) => ({ id, rewards });
const key1 = reportKey("j1", "p1");

test("a posted, ended mission is pending for its team only, and only once its report is posted", () => {
  const missions = [mission("j1", ended(), { held: true })];
  assert.deepEqual(projectedReports(missions, agent("a1")), {
    [key1]: { journalId: "j1", periodKey: "p1", missionName: "Mission j1", status: "pending", order: 1 }
  });
  assert.deepEqual(projectedReports(missions, agent("someone-else")), {});
  assert.deepEqual(projectedReports([mission("j1", ended({ reportPosted: false }))], agent("a1")), {});
  // In play again, or never given a period of its own: nothing a player can settle.
  assert.deepEqual(projectedReports([mission("j1", ended({ state: "active" }))], agent("a1")), {});
  assert.deepEqual(projectedReports([mission("j1", ended({ periodKey: null }))], agent("a1")), {});
});

test("a filed mission stays pending without a posted report, and a deleted one leaves the map", () => {
  const filed = ended({ state: "filed", reportPosted: false });
  const current = projectedReports([mission("j1", filed)], agent("a1"));
  assert.equal(current[key1].status, "pending");
  assert.deepEqual(reportChanges(current, projectedReports([], agent("a1"))), { set: {}, remove: [key1] });
});

test("a settlement, also of 0 XP, and Won't settle are told apart; a reopened reward is pending again", () => {
  const held = [mission("j1", ended(), { held: true })];
  const settled = agent("a1", { p1: { totalXP: 0, settlementId: "s" } });
  assert.equal(projectedReports(held, settled)[key1].status, "settled");
  assert.equal(projectedReports(held, agent("a1", { p1: { totalXP: 500, reopened: true } }))[key1].status, "pending");
  const waived = [mission("j1", ended({ settleWaived: { a1: true } }), { held: true })];
  assert.equal(projectedReports(waived, agent("a1"))[key1].status, "waived");
  assert.equal(projectedReports(waived, agent("a2"))[key1].status, "pending");
  // Settled and waived entries are kept only for the mission the setting holds.
  assert.deepEqual(projectedReports([mission("j1", ended())], settled), {});
});

test("several missions stay pending side by side and are read earliest first", () => {
  const missions = [
    mission("j2", ended({ periodKey: "p2", playedOrder: 2 }), { held: true }),
    mission("j1", ended({ state: "filed" }))
  ];
  const map = projectedReports(missions, agent("a1"));
  assert.deepEqual(
    pendingReportsOf(map).map(entry => entry.journalId),
    ["j1", "j2"]
  );
  // Settling the first leaves the second owed.
  const after = projectedReports(missions, agent("a1", { p1: { totalXP: 100 } }));
  assert.deepEqual(
    pendingReportsOf(after).map(entry => entry.journalId),
    ["j2"]
  );
});

test("a malformed or non-pending entry is never read as owed", () => {
  assert.deepEqual(
    pendingReportsOf({
      a: null,
      b: { status: "pending" },
      c: { status: "settled", journalId: "j", periodKey: "p" },
      d: { status: "pending", journalId: "j", periodKey: 7 }
    }),
    []
  );
});

test("a request mark is kept only while its prompt is open and the report is still pending", () => {
  const missions = [mission("j1", ended(), { held: true })];
  const current = { [key1]: { ...projectedReports(missions, agent("a1"))[key1], requestedAt: 50, requestedBy: "u1" } };
  const open = projectedReports(missions, agent("a1"), { current, open: key => key === key1 });
  assert.equal(open[key1].requestedAt, 50);
  assert.equal(reportChanges(current, open), null);
  const closed = projectedReports(missions, agent("a1"), { current });
  assert.equal("requestedAt" in closed[key1], false);
  assert.deepEqual(Object.keys(reportChanges(current, closed).set), [key1]);
  const settled = projectedReports(missions, agent("a1", { p1: { totalXP: 1 } }), { current, open: () => true });
  assert.equal("requestedAt" in settled[key1], false);
});

test("a settle control reads requested only for a recent mark with a GC connected", () => {
  const now = 1_000_000,
    asked = { status: "pending", requestedAt: now - 1000 };
  assert.equal(settleControlState({ status: "pending" }, { now }), "ready");
  assert.equal(settleControlState(asked, { now }), "requested");
  assert.equal(settleControlState(asked, { now, gcConnected: false }), "noGC");
  assert.equal(settleControlState({ status: "pending" }, { now, gcConnected: false }), "noGC");
  assert.equal(settleControlState({ ...asked, requestedAt: now - REQUEST_TTL_MS - 1 }, { now }), "ready");
  assert.equal(settleControlState({ status: "pending" }, { now, sending: true }), "sending");
  // The GC presses to open the prompt, whatever a player asked.
  assert.equal(settleControlState(asked, { now, isGM: true }), "ready");
});

test("a saved request mark says how long it has left, so a reloaded client can redraw when it ends", () => {
  const now = 1_000_000;
  assert.equal(requestExpiresIn({ requestedAt: now - 1000 }, now), REQUEST_TTL_MS - 1000);
  assert.equal(requestExpiresIn({ requestedAt: now - REQUEST_TTL_MS }, now), null);
  // Stamped by the GC's clock and read by this one's: a little ahead is a request made now (#613).
  assert.equal(requestExpiresIn({ requestedAt: now + 5 }, now), REQUEST_TTL_MS);
  assert.equal(requestExpiresIn({ requestedAt: now + REQUEST_TTL_MS }, now), null);
  assert.equal(requestExpiresIn({ status: "pending" }, now), null);
  assert.equal(requestExpiresIn(null, now), null);
});

test("a key is safe inside a dotted update path", () => {
  assert.equal(reportKey("a.b", "c.d").includes("."), false);
  assert.notEqual(reportKey("a", "b|c"), reportKey("a|b", "c"));
});

/* -------------------------------------------- */
/*  Advancement                                  */
/* -------------------------------------------- */

const source = (level = 1, xp = 1000000) => ({
  xp,
  abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: 12 }])),
  progression: Array.from({ length: level }, () => ({ classId: "test", vitality: 4, skills: {} }))
});
const context = (baseline = 1) => ({
  actorUuid: "Actor.level",
  effects: {},
  periods: {
    mission: "first",
    missionCareerLevels: { version: 1, mission: "first", levels: { "Actor.level": baseline } }
  }
});

test("a refused level says which rule refused it, and only the timing rules are advisory", () => {
  const plan = (system, more = {}) => advancementPlan(system, cfg, { ...context(), ...more });
  assert.deepEqual(
    [plan(source(), { missionActive: true }), plan(source(2)), plan(source(1, 0))].map(p => [p.code, p.advisory]),
    [
      ["missionActive", true],
      ["limit", true],
      ["xp", true]
    ]
  );
  const unseen = plan(source(), { actorUuid: "Actor.other" });
  assert.deepEqual([unseen.code, unseen.advisory], ["snapshot", true]);
  const cap = plan(source(20));
  assert.deepEqual([cap.allowed, cap.code, cap.advisory], [false, "cap", false]);
  assert.equal(plan(source()).allowed, true);
  // A campaign limit that cannot be read refuses before any rule an owner could set aside.
  const badLimit = { effects: { betweenMissionLevels: 5 } };
  for (const more of [{ missionActive: true }, { actorUuid: "Actor.other" }, {}]) {
    const refused = plan(source(), { ...badLimit, ...more });
    assert.deepEqual([refused.allowed, refused.code, refused.advisory], [false, "limitConfig", false]);
  }
  // Creation and a GC's level grant never read the limit.
  assert.equal(plan({ ...source(), progression: [] }, badLimit).allowed, true);
  const grant = { version: 1, mission: "first", confirmed: true, note: "Agreed", mode: "grant", ceiling: 2 };
  assert.equal(plan(source(), { ...badLimit, review: grant }).gcGrant, true);
});

const cls = {
  id: "test",
  name: "Test",
  type: "class",
  system: { identifier: "test", vitalityDie: 8, skillPoints: 0, classSkills: [], table: [] }
};

test("vitality waits only on a later level with a rolled die, no roll and no kept history", () => {
  const system = {
    progression: [
      { classId: "test", vitality: 0 },
      { classId: "test", vitality: 5 },
      { classId: "test", vitality: 0 },
      { classId: "test", vitality: 0, vitalityHistoryId: "kept" },
      { classId: "none", vitality: 0 }
    ]
  };
  assert.deepEqual(pendingVitalityLevels(system, [cls], {}), [2]);
  // A campaign that fixes the die leaves nothing to roll.
  assert.deepEqual(pendingVitalityLevels(system, [cls], { fixedVitalityByDie: { 8: 5 } }), []);
  assert.deepEqual(pendingVitalityLevels({ progression: [{ classId: "test", vitality: 0 }] }, [cls], {}), []);
});

function actor({ missionActive = false, fighting = false } = {}) {
  const periods = context().periods;
  globalThis.CONFIG = { SPYCRAFT: cfg };
  globalThis.game = {
    user: { id: "owner", name: "Pat", isGM: false },
    i18n: { localize: s => s, format: s => s },
    settings: {
      get: (_id, key) => (key === "usagePeriods" ? periods : key === "mission" ? { active: missionActive } : {})
    }
  };
  let n = 0;
  globalThis.foundry = { utils: { deepClone: structuredClone, randomID: () => `id${++n}` } };
  globalThis.ui = { notifications: { warn: () => {}, info: () => {} } };
  const C = ActorProgression(class {});
  const a = Object.assign(new C(), {
    type: "agent",
    name: "Kestrel",
    isOwner: true,
    uuid: "Actor.level",
    flags: {},
    items: [cls],
    participatingCombat: fighting ? { started: true } : null,
    system: computeAgent(source(), [cls], cfg),
    writes: [],
    async update(patch) {
      this.writes.push(patch);
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.split(".");
        let at = this;
        for (const part of keys.slice(0, -1)) at = at[part] ??= {};
        at[keys.at(-1)] = structuredClone(value);
      }
      computeAgent(this.system, this.items, cfg, {});
    },
    async syncGrantedFeats() {},
    rolled: [],
    async rollVitality(index) {
      this.rolled.push(index);
      this.system.progression[index].vitality = 6;
    }
  });
  return a;
}

/** Answer the override review as given for the length of `run`, and say how often it was asked. */
async function withOverride(decision, run) {
  const before = registeredActorPrompt("progression.levelOverride"),
    asked = [];
  registerActorPrompts({
    "progression.levelOverride": (_actor, { items }) => {
      asked.push(items);
      return { decision };
    }
  });
  try {
    await run(asked);
  } finally {
    registerActorPrompts({ "progression.levelOverride": before });
  }
}

test("a level during a mission is refused without the question, and added with a logged override when confirmed", async () => {
  const a = actor({ missionActive: true });
  assert.equal(a.advancementStatus.code, "missionActive");
  await withOverride("proceed", async asked => {
    assert.equal(await a.addClassLevel(cls, { promptVitality: false }), null);
    assert.equal(asked.length, 0, "no question unless the caller asks for one");
    assert.equal(a.system.progression.length, 1);

    assert.equal(await a.addClassLevel(cls, { promptVitality: false, askOverride: true }), cls);
    assert.equal(asked.length, 1);
    assert.deepEqual(
      asked[0].map(item => [item.category, item.before, item.after]),
      [["level", 1, 2]]
    );
    assert.match(asked[0][0].reason, /between missions/);
  });
  assert.equal(a.system.progression.length, 2);
  // The level and its note are one write.
  const write = a.writes.find(patch => "system.progression" in patch),
    logged = Object.entries(write).filter(([path]) => path.startsWith("flags.spycraft2.exceptionLog."));
  assert.equal(logged.length, 1);
  assert.deepEqual(
    [logged[0][1].category, logged[0][1].before, logged[0][1].after, logged[0][1].role, logged[0][1].userId],
    ["level", 1, 2, "Owner", "owner"]
  );
});

test("XP short during a mission is reviewed and noted with the timing rule, in one question", async () => {
  const a = actor({ missionActive: true });
  a.system.xp = 0;
  computeAgent(a.system, a.items, cfg, {});
  await withOverride("proceed", async asked => {
    assert.equal(await a.addClassLevel(cls, { promptVitality: false, askOverride: true }), cls);
    assert.equal(asked.length, 1);
    assert.equal(asked[0].length, 2);
    assert.match(asked[0][0].reason, /between missions/);
    assert.match(asked[0][1].reason, /XP/);
  });
  const write = a.writes.find(patch => "system.progression" in patch);
  assert.equal(Object.keys(write).filter(path => path.startsWith("flags.spycraft2.exceptionLog.")).length, 2);
});

test("Cancel on the override review writes nothing", async () => {
  const a = actor({ missionActive: true });
  await withOverride("cancel", async asked => {
    assert.equal(await a.addClassLevel(cls, { promptVitality: false, askOverride: true }), null);
    assert.equal(asked.length, 1);
  });
  assert.equal(a.system.progression.length, 1);
  assert.deepEqual(a.writes, []);
});

test("a level in a fight is asked about; a level in the standard window is not, and logs nothing", async () => {
  const fighting = actor({ fighting: true });
  assert.deepEqual([fighting.advancementStatus.code, fighting.advancementStatus.advisory], ["combat", true]);
  await withOverride("proceed", async asked => {
    await fighting.addClassLevel(cls, { promptVitality: false, askOverride: true });
    assert.equal(asked.length, 1);
    const calm = actor();
    assert.equal(calm.advancementStatus.allowed, true);
    await calm.addClassLevel(cls, { promptVitality: false, askOverride: true });
    assert.equal(asked.length, 1);
    assert.equal(calm.system.progression.length, 2);
    assert.equal(
      calm.writes.some(patch => Object.keys(patch).some(path => path.includes("exceptionLog"))),
      false
    );
  });
});

test("Career Level 20 stays a fixed limit: no question, no level", async () => {
  const a = actor();
  a.system = computeAgent(source(20), [cls], cfg);
  await withOverride("proceed", async asked => {
    assert.equal(await a.addClassLevel(cls, { promptVitality: false, askOverride: true }), null);
    assert.equal(asked.length, 0);
  });
  assert.equal(a.system.progression.length, 20);
});

test("gaining a level calls the one handoff hook, and a refusal does not", async () => {
  const a = actor(),
    calls = [];
  globalThis.Hooks = { callAll: (name, ...args) => calls.push([name, ...args]) };
  try {
    await a.addClassLevel(cls, { promptVitality: false });
    assert.deepEqual(calls, [["spycraft2.levelGained", a, 2]]);
    // One level between missions: the second is refused.
    assert.equal(await a.addClassLevel(cls, { promptVitality: false }), null);
    assert.equal(calls.length, 1);
  } finally {
    delete globalThis.Hooks;
  }
});

/** Answer the vitality question as given for the length of `run`. */
async function withVitalityAnswer(answer, run) {
  const before = registeredActorPrompt("progression.addClassLevel2");
  registerActorPrompts({ "progression.addClassLevel2": answer });
  try {
    await run();
  } finally {
    registerActorPrompts({ "progression.addClassLevel2": before });
  }
}

test("Resume advancement rolls once: a stale button, or a roll made while the question is open, does nothing", async () => {
  const a = actor();
  await a.addClassLevel(cls, { promptVitality: false });
  assert.deepEqual(a.pendingVitality, [1]);

  await withVitalityAnswer(
    () => false,
    async () => assert.equal(await a.resumeVitality(1), "kept")
  );
  assert.deepEqual([a.rolled, a.pendingVitality], [[], [1]], "closing the question keeps the level waiting");

  // Another owner rolls while this client's question is open.
  await withVitalityAnswer(
    () => {
      a.system.progression[1].vitality = 3;
      return true;
    },
    async () => assert.equal(await a.resumeVitality(1), "done")
  );
  assert.deepEqual(a.rolled, [], "no second roll");
  assert.equal(a.system.progression[1].vitality, 3);

  // A button drawn before that roll.
  let asked = 0;
  await withVitalityAnswer(
    () => {
      asked += 1;
      return true;
    },
    async () => assert.equal(await a.resumeVitality(1), "done")
  );
  assert.equal(asked, 0);

  // Another owner swaps the level for a different class while this client's question is open.
  const c = actor();
  await c.addClassLevel(cls, { promptVitality: false });
  await withVitalityAnswer(
    () => {
      c.items.push({
        ...cls,
        id: "other",
        name: "Other",
        system: { ...cls.system, identifier: "other", vitalityDie: 12 }
      });
      c.system.progression[1].classId = "other";
      return true;
    },
    async () => assert.equal(await c.resumeVitality(1), "changed")
  );
  assert.deepEqual(c.pendingVitality, [1], "the new class's level still waits");
  assert.deepEqual(c.rolled, [], "the old answer rolls nothing for the new class");

  const b = actor();
  await b.addClassLevel(cls, { promptVitality: false });
  await withVitalityAnswer(
    () => true,
    async () => assert.equal(await b.resumeVitality(1), "rolled")
  );
  assert.deepEqual([b.rolled, b.pendingVitality], [[1], []]);
});

/* -------------------------------------------- */
/*  The Level up cue on a Drained agent (#663)   */
/* -------------------------------------------- */

/**
 * A Drained agent as its GC's sheet reads it. `computed` counts each computation of the complete saved career, and
 * `prepare()` stands for a data preparation, which opens and empties the place that computation is kept in.
 */
function drainedAgent(level) {
  const a = actor();
  game.user.isGM = true;
  game.time = { worldTime: 0 };
  const settings = game.settings.get;
  game.settings.get = (id, key) => (key === "campaign" ? a.campaign : settings(id, key));
  Object.defineProperty(a, "attributeRuleContext", { get: () => ({ worldTime: game.time.worldTime }) });
  return Object.assign(a, {
    campaign: { qualities: [] },
    flags: { spycraft2: { drained: { levels: 1 } } },
    computed: 0,
    system: Object.assign(computeAgent(source(level), [cls], cfg), {
      toObject() {
        a.computed += 1;
        return source(this.progression.length, this.xp);
      }
    }),
    prepare() {
      this.system.ownedCareerMemo = null;
    }
  });
}

test("a Drained agent with a full career is told of the cap without computing that career", () => {
  const a = drainedAgent(20);
  a.prepare();
  assert.deepEqual(a.advancementStatus, advancementPlan(source(20), cfg, context()));
  assert.equal(a.advancementStatus.code, "cap");
  assert.equal(a.computed, 0);
});

test("a Drained agent's complete career is computed once for each preparation, world time and campaign", () => {
  const a = drainedAgent(3),
    read = () => [a.advancementStatus.code, a.computed];
  a.prepare();
  assert.deepEqual(
    [read(), read()],
    [
      ["limit", 1],
      ["limit", 1]
    ]
  );
  // Neither of these prepares the agent again, and the career is computed from both.
  game.time.worldTime = 60;
  assert.deepEqual(
    [read(), read()],
    [
      ["limit", 2],
      ["limit", 2]
    ]
  );
  a.campaign = { qualities: ["fast-growth"] };
  assert.deepEqual(
    [read(), read()],
    [
      ["limit", 3],
      ["limit", 3]
    ]
  );
  a.prepare();
  assert.deepEqual(read(), ["limit", 4]);
  // A player is answered before the career is read at all.
  game.user.isGM = false;
  assert.deepEqual(read(), ["drained", 4]);
});

test("nothing is kept for an agent whose data no preparation looks after", () => {
  const a = drainedAgent(3);
  assert.deepEqual([a.advancementStatus.code, a.advancementStatus.code, a.computed], ["limit", "limit", 2]);
  assert.equal("ownedCareerMemo" in a.system, false);
});

test("preparing a Drained agent's data again drops the career kept for its Level up cue", () => {
  // The bench's actor keeps one system object across preparations, as the sheet benchmark does.
  const probe = `
    import { withEngineCallCounter } from "./tools/bench/lib/engine-counter-hook.mjs";
    import { installSheetShim } from "./tools/bench/sheet-shim.mjs";
    import { buildFixtureBundle } from "./tools/bench/fixtures.mjs";
    const shim = await installSheetShim({ foundryAppPath: null });
    const models = await import("./module/data/_module.mjs");
    const { SpycraftActor } = await import("./module/documents/actor.mjs");
    const fixtures = buildFixtureBundle();
    const world = { ActorCtor: SpycraftActor, models, CollectionCtor: shim.FoundryCollection };
    const agent = shim.seedCombatWorld(fixtures, world).actors.get(fixtures["agent-l20-stress"].id);
    const read = () => {
      let status;
      const { counters } = withEngineCallCounter(() => (status = agent.advancementStatus));
      return [status.code ?? "allowed", counters.computeAgentCalls > 0];
    };
    const out = { full: read() };
    // One level short of a full career, so that the answer needs the whole career.
    agent.system.progression.pop();
    const system = agent.system;
    agent.reset();
    out.first = read();
    out.again = read();
    agent.reset();
    out.prepared = read();
    out.sameSystem = agent.system === system;
    game.time.worldTime += 6;
    out.later = read();
    out.laterAgain = read();
    console.log(JSON.stringify(out));
    process.exit(0);`;
  const out = JSON.parse(
    execFileSync(
      process.execPath,
      ["--import", "./tools/bench/lib/register-engine-counter.mjs", "--input-type=module", "-e", probe],
      { cwd: REPO_ROOT, encoding: "utf8" }
    )
      .trim()
      .split(/\r?\n/)
      .pop()
  );
  assert.deepEqual(out, {
    full: ["cap", false],
    first: ["allowed", true],
    again: ["allowed", false],
    prepared: ["allowed", true],
    sameSystem: true,
    later: ["allowed", true],
    laterAgain: ["allowed", false]
  });
});

test("the rail asks whether a level may be gained only when it can show the answer", () => {
  let asked = 0;
  const agent = (status, { reports = {}, xp = 5000 } = {}) => ({
    type: "agent",
    name: "Kestrel",
    flags: { spycraft2: { pendingMissionReports: reports } },
    system: { xp, xpNext: 1000, level: 3 },
    get advancementStatus() {
      asked += 1;
      return status;
    }
  });
  const allowed = { allowed: true },
    waiting = { allowed: false, code: "limit", reason: "After the next mission." },
    reports = { "j1|p1": { status: "pending", journalId: "j1", periodKey: "p1", missionName: "Night Train" } };
  actor();

  assert.equal(advancementCues(agent(allowed), { editable: true }).levelUpReady, true);
  assert.equal(advancementCues(agent(waiting), { editable: true }).levelUpWait.tip, "After the next mission.");
  // A sheet that cannot be edited still says why the level waits, and offers nothing to press.
  const readOnly = advancementCues(agent(waiting, { reports }));
  assert.deepEqual(
    [readOnly.levelUpReady, readOnly.levelUpWait.tip, readOnly.pendingXP],
    [false, "After the next mission.", null]
  );
  assert.equal(advancementCues(agent(allowed)).levelUpReady, false);
  assert.equal(asked, 4);

  // A fight's own controls come first, and XP still to settle takes the cue's place on the rail.
  const fighting = advancementCues(agent(allowed), { editable: true, fighting: true });
  assert.deepEqual([fighting.levelUpReady, fighting.levelUpWait], [false, null]);
  const settling = advancementCues(agent(allowed, { reports }), { editable: true });
  assert.deepEqual([settling.levelUpReady, settling.levelUpWait, settling.pendingXP.journalId], [false, null, "j1"]);
  // Nor is it asked before the XP for the next level is earned.
  advancementCues(agent(allowed, { xp: 0 }), { editable: true });
  assert.equal(asked, 4);
});

/* -------------------------------------------- */
/*  Corrections after a settlement               */
/* -------------------------------------------- */

test("settling again shows the difference at the mission's figures now, up or down", async () => {
  const { resettleDelta } = await import("../module/apps/gc/missions/plans/end.mjs");
  const reward = { level: 3, threatLevel: 3, baseXP: 400, awardBaseBonus: 50, coreXP: 1350 };
  const same = { level: 3 };
  assert.equal(resettleDelta(reward, { baseXP: 500, threatLevel: 3 }, same), 300);
  assert.equal(resettleDelta(reward, { baseXP: 300, threatLevel: 3 }, same), -300);
  // A Threat Level under the agent's level cuts the multiplier; none kept settles at the agent's level.
  assert.equal(resettleDelta(reward, { baseXP: 400, threatLevel: 2 }, same), -450);
  assert.equal(resettleDelta(reward, { baseXP: 400, threatLevel: null }, same), 0);
  // A record from an older build that kept no multiplied total cannot say.
  assert.equal(resettleDelta({ level: 3, baseXP: 400 }, { baseXP: 500, threatLevel: 3 }, same), null);
  assert.equal(resettleDelta(null, { baseXP: 500 }, same), null);
  // The settlement is worked out at the agent's level now, so a level gained since leaves no sure figure.
  assert.equal(resettleDelta(reward, { baseXP: 500, threatLevel: 5 }, { level: 4 }), null);
  assert.equal(resettleDelta(reward, { baseXP: 500, threatLevel: 3 }), null);
  // Nor does a settlement that held a bonus past the multiplier, which the prompt asks for again.
  for (const key of ["triumphXP", "crossroadsXP", "additionalXP"])
    assert.equal(resettleDelta({ ...reward, [key]: 50 }, { baseXP: 500, threatLevel: 3 }, same), null);
});
