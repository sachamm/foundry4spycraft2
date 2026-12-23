import test from "node:test";
import assert from "node:assert/strict";
import { digestOf } from "../module/apps/gc/missions/ops-core.mjs";
import { defaultMissionRecord, defaultStoryScene } from "../module/apps/gc/missions/record.mjs";
import { startOperation } from "../module/apps/gc/missions/plans/start-op.mjs";
import { startConfirmedLines } from "../module/apps/gc/missions/plans/start.mjs";
import { installLockedWorld } from "./lib/busy-character-world.mjs";
import { makeServer, settle } from "./lib/missions-ops-world.mjs";

class Refusal extends Error {
  name = "Refusal";
}
const d = (year, month = null, day = null, hour = null) => ({ year, month, day, hour });
const clone = value => structuredClone(value);
const SEASONS = {
  s1: { name: "Season 1", qualities: [], sort: 1 },
  vienna: { name: "Vienna 1962-63", qualities: ["historical"], historicalYear: 1962, sort: 2 }
};
const DICE = { formula: "1d4", fixed: null };

/** A table: Cold Lantern filed in the setting, Paper Moon planned, and a host that keeps what a world would. */
function table({
  agents = {},
  rolls = { "1d20": 3, "1d4": 4 },
  gcDice = { current: true, value: 7, caliber: 3 }
} = {}) {
  const cold = { ...defaultMissionRecord(), name: "Cold Lantern", state: "filed", playedOrder: 3, order: 1 };
  const paper = {
    ...defaultMissionRecord(),
    name: "Paper Moon",
    code: "PM",
    order: 2,
    caliber: 2,
    seasonId: "vienna",
    date: d(1962, 10, 1),
    team: ["kestrel", "gannet", "tinker"],
    storyScenes: { a: { ...defaultStoryScene("intel"), sort: 1, maps: ["m1"] } }
  };
  const server = makeServer({
    mission: { ...cold, missionId: "cold", rev: 3, pending: null },
    journals: {
      cold: { name: "Cold Lantern", record: { ...cold, mirrorOf: 2 } },
      paper: { name: "Paper Moon", record: paper }
    }
  });
  Object.assign(server.settings, { seasons: clone(SEASONS), campaign: { seasonId: "s1", qualities: [] } });
  Object.assign(server, {
    period: 7,
    clock: d(1962, 3, 15, 9),
    map: null,
    messages: {},
    rolled: [],
    gcDice: clone(gcDice),
    sessionAdjusted: 0,
    refusePeriod: false,
    brokenAgent: null,
    agents: {
      kestrel: { name: "Kestrel", level: 3, targeted: false, liquidationMissions: 2, downtimeFrom: null, care: {} },
      gannet: { name: "Gannet", level: 3, targeted: true, liquidationMissions: 1, downtimeFrom: null, care: {} },
      tinker: {
        name: "Tinker",
        level: 3,
        targeted: false,
        liquidationMissions: 0,
        downtimeFrom: d(1962, 3, 20),
        care: { i1: {} },
        injuries: { i1: "broken limb" }
      },
      ...clone(agents)
    }
  });
  const host = {
    world: () => ({
      clock: clone(server.clock),
      agents: Object.entries(server.agents).map(([id, agent]) => ({
        id,
        name: agent.name,
        level: agent.level,
        targeted: agent.targeted,
        liquidationMissions: agent.liquidationMissions,
        downtimeFrom: agent.downtimeFrom,
        injuries: Object.entries(agent.injuries ?? {}).map(([injuryId, name]) => ({
          id: injuryId,
          name,
          dice: DICE,
          care: agent.care[injuryId] ?? {}
        }))
      })),
      session: { running: true },
      gcDice: clone(server.gcDice),
      maps: { m1: "Control's office" },
      viewedMap: null,
      timers: 0,
      owed: [],
      briefing: { pageId: server.briefingPage ?? "brief", hasText: true }
    }),
    period: () => server.period,
    async startPeriod() {
      // The world's own period service, as the real host calls it (start-host.mjs).
      if (server.startPeriodWith) return void (await server.startPeriodWith());
      if (server.brokenPeriod) throw new Error("the period could not be saved");
      if (server.refusePeriod) throw new Refusal("Review the interrupted start first.");
      server.write("period", {});
      server.period += 1;
    },
    periodKey: () => `p${server.period}`,
    sessionKey: () => "s1",
    sceneKey: () => "sc1",
    now: () => 123456,
    randomID: () => `id${(server.serial += 1)}`,
    async roll(formula) {
      server.rolled.push(formula);
      return { total: rolls[formula], json: `${formula}=${rolls[formula]}` };
    },
    agent(id) {
      const agent = server.agents[id];
      // Something recorded on the agent after the rolls were stored and before the write reads them.
      if (agent && server.beforeAgentWrite && server.settings.mission.pending?.effects)
        server.beforeAgentWrite(id, agent);
      // Something corrected after the mission was adopted and before the rolls are stored.
      const pending = server.settings.mission.pending;
      if (agent && server.beforeRolls && pending?.plan && !pending.effects) server.beforeRolls(id, agent);
      return agent
        ? {
            liquidationMissions: agent.liquidationMissions,
            downtimeFrom: agent.downtimeFrom,
            care: clone(agent.care),
            injuries: Object.keys(agent.injuries ?? {})
          }
        : null;
    },
    async writeAgent(id, write) {
      const agent = server.agents[id];
      if (!agent) return null;
      if (server.brokenAgent === id) throw new Error(`${id}: cannot write`);
      server.write("agent", { id });
      const wrote = {};
      if ("liquidationMissions" in write)
        wrote.liquidationMissions = agent.liquidationMissions = write.liquidationMissions;
      if (write.downtimeFrom) wrote.downtimeFrom = agent.downtimeFrom = write.downtimeFrom;
      for (const [injuryId, care] of Object.entries(write.care)) {
        const { healed, ...rest } = care;
        wrote[`care.${injuryId}`] = agent.care[injuryId] = {
          ...agent.care[injuryId],
          ...rest,
          ...(healed ? { healed } : {})
        };
      }
      // The write lands and what follows it fails, as when the checkpoint after it cannot be saved.
      if (server.failAfterAgent?.id === id && server.failAfterAgent.times > 0) {
        server.failAfterAgent.times -= 1;
        throw new Error(`${id}: written, then the step stopped`);
      }
      return wrote;
    },
    async post(key, kind, data) {
      if (key in server.messages) return;
      if (server.brokenMessage === key) throw new Error(`${key}: a module stopped the message`);
      server.write("message", { key });
      server.messages[key] = { kind, ...clone(data) };
    },
    async adjustSessionDice() {
      server.write("sessionDice", {});
      server.sessionAdjusted = 1;
    },
    async changeGCDice(change) {
      // The pool as it is at the write, which may differ from the one the step read.
      if (server.beforeDiceWrite) server.beforeDiceWrite(server.gcDice);
      const patch = change(clone(server.gcDice));
      if (!patch) return;
      server.write("gcDice", {});
      Object.assign(server.gcDice, patch);
    },
    async setClock(date) {
      server.write("clock", {});
      server.clock = clone(date);
    },
    async activateMap(sceneId) {
      server.write("map", {});
      server.map = sceneId;
    },
    briefingPageId: () => server.briefingPage ?? "brief",
    async showBriefing(journalId, pageId) {
      server.write("briefing", {});
      server.shown = `${journalId}:${pageId}`;
    }
  };
  const { def, effects, worldOf } = startOperation(host);
  const registries = { ops: new Map([["start", def]]), effects: new Map(Object.entries(effects)) };
  const ana = server.client("ana", { registries });
  const digest = (choices = {}) => {
    const setting = server.settings.mission;
    const current = {
      journalId: "paper",
      name: "Paper Moon",
      record: server.journals.get("paper").record,
      inPlayRecord: setting,
      setting: { missionId: setting.missionId },
      seasons: server.settings.seasons,
      campaign: server.settings.campaign,
      journals: [...server.journals.values()]
    };
    return digestOf(startConfirmedLines(current.record, worldOf(current, choices)));
  };
  // The dialog sends the digest of what it showed with its ticks.
  const start = (choices = {}, opts = {}) =>
    ana.ops.missionOp("start", { journalId: "paper", choices }, { digest: digest(choices), ...opts });
  return { server, ana, host, start, digest };
}

// A roll whose stored result was lost with a failed write was seen by nobody and is made again, so the number of
// rolls evaluated and the ids made on the way are not part of the outcome; what was posted and written is.
const outcome = server => JSON.parse(JSON.stringify(outcomeOf(server)).replace(/"id\d+"/g, '"id"'));
const outcomeOf = server => ({
  mission: { ...server.settings.mission, rev: undefined },
  sceneState: server.settings.sceneState,
  campaign: server.settings.campaign,
  journals: [...server.journals.values()].map(journal => ({
    ...journal,
    record: { ...journal.record, mirrorOf: undefined }
  })),
  agents: server.agents,
  messages: server.messages,
  period: server.period,
  clock: server.clock,
  map: server.map,
  shown: server.shown,
  gcDice: server.gcDice
});

test("Start carries out its preview: record, season, clock, story scene, map, agents, dice and notes", async () => {
  const { server, start } = table();
  const result = await start();
  assert.equal(result.ok, true, result.message);
  assert.deepEqual(result.result, { journalId: "paper" });
  const mission = server.settings.mission;
  assert.equal(mission.missionId, "paper");
  assert.equal(mission.pending, null);
  assert.equal(mission.state, "active");
  assert.equal(mission.active, true);
  assert.equal(mission.threatLevel, 2);
  assert.equal(mission.startedAt, 123456);
  assert.equal(mission.periodKey, "p8");
  assert.equal(mission.playedOrder, 4);
  assert.equal(mission.storyScenes.a.played.order, 1);
  assert.equal(mission.storyScenes.a.played.counted, false);
  assert.equal(server.period, 8);
  // The mission the setting held was stamped with the period it was played in and mirrored before it was replaced.
  const cold = server.journals.get("cold").record;
  assert.equal(cold.periodKey, "p7");
  assert.equal(cold.state, "filed");
  assert.equal(cold.mirrorOf, 4);
  assert.equal(server.journals.get("paper").record.mirrorOf, mission.rev);
  assert.deepEqual(server.settings.campaign, { seasonId: "vienna", qualities: ["historical"] });
  assert.deepEqual(server.clock, d(1962, 10, 1));
  assert.deepEqual(server.settings.sceneState, { storySceneId: "a", dramatic: false, scene: "sc1" });
  assert.equal(server.map, "m1");
  // Liquidation: Kestrel's count resets, Gannet's rises and the roll of 3 against 6 marks him.
  assert.equal(server.agents.kestrel.liquidationMissions, 0);
  assert.equal(server.agents.gannet.liquidationMissions, 2);
  assert.deepEqual(
    mission.scriptedEvents.map(event => [event.id, event.actor, event.source]),
    [["marked-for-death", "gannet", "liquidation"]]
  );
  // Healing: a time of 4 is rolled once, then 1 for the mission and 6 full months heal it.
  assert.deepEqual(server.agents.tinker.care.i1, { healingTotal: 4, missions: 7, healed: true });
  assert.deepEqual(server.agents.tinker.downtimeFrom, { year: 1962, month: 10, day: 1 });
  assert.deepEqual(server.agents.kestrel.downtimeFrom, { year: 1962, month: 10, day: 1 });
  assert.deepEqual(server.rolled, ["1d20", "1d4"]);
  assert.equal(server.sessionAdjusted, 1);
  assert.deepEqual(server.gcDice, { current: true, value: 5, caliber: 2, caliberShortfall: 0 });
  assert.deepEqual(Object.keys(server.messages).sort(), [
    "card",
    "gcNote",
    "healingTime:tinker:i1",
    "liquidation:gannet",
    "undoHealing",
    "undoLiquidation"
  ]);
  assert.deepEqual(
    server.messages.undoLiquidation.agents.map(agent => [agent.id, agent.before.liquidationMissions, agent.wrote]),
    [
      ["kestrel", 2, { liquidationMissions: 0, downtimeFrom: { year: 1962, month: 10, day: 1 } }],
      ["gannet", 1, { liquidationMissions: 2, downtimeFrom: { year: 1962, month: 10, day: 1 } }]
    ]
  );
  assert.deepEqual(
    server.messages.undoHealing.agents.map(agent => agent.id),
    ["kestrel", "gannet", "tinker"]
  );
});

test("a failure after each write of a Start, then reconciliation, equals an uninterrupted run", async () => {
  const whole = table();
  assert.equal((await whole.start()).ok, true);
  const total = whole.server.writes.length;
  assert.ok(total > 20);
  for (let at = 2; at <= total; at += 1) {
    const { server, ana, start } = table();
    server.failAt = at;
    await start().then(
      result => assert.equal(result.ok, true, `write ${at}: a failed step is retried once`),
      error => assert.match(error.message, /write failed/)
    );
    await settle();
    const report = await ana.ops.reconcileMissions();
    assert.equal(report.status, "done", `write ${at}`);
    assert.deepEqual(outcome(server), outcome(whole.server), `after a failure at write ${at}`);
  }
  // The first write is the setting with `pending`: when it fails nothing was begun.
  const untouched = table();
  untouched.server.failAt = 1;
  await assert.rejects(untouched.start());
  assert.equal(untouched.server.period, 7);
  assert.equal(untouched.server.settings.mission.missionId, "cold");
});

test("what the GC unticked or typed holds through a failure at each write and its repair", async () => {
  // Gannet's liquidation roll and Tinker's healing are left out, and the GC's dice are set to 9 by hand.
  const choices = { skip: { liquidation: ["gannet"], healing: ["tinker"] }, gcDice: 9, briefing: false };
  const whole = table();
  const tinker = clone(whole.server.agents.tinker);
  assert.equal((await whole.start(choices)).ok, true);
  assert.equal(whole.server.agents.gannet.liquidationMissions, 1, "Gannet's count is left as it was");
  assert.equal("liquidation:gannet" in whole.server.messages, false);
  assert.deepEqual(whole.server.agents.tinker.care, tinker.care, "Tinker's healing is left alone");
  assert.deepEqual(whole.server.agents.tinker.downtimeFrom, tinker.downtimeFrom);
  assert.equal(whole.server.agents.kestrel.liquidationMissions, 0, "what stayed ticked is done");
  const { startSet, ...pool } = whole.server.gcDice;
  assert.deepEqual(pool, { current: true, value: 9, caliber: 2, caliberShortfall: 0 });
  assert.match(startSet, /^paper:.+/, "the pool keeps which Start set it");
  assert.equal(whole.server.shown, undefined, "the Briefing was unticked");
  const total = whole.server.writes.length;
  for (let at = 2; at <= total; at += 1) {
    const { server, ana, start } = table();
    server.failAt = at;
    await start(choices).then(
      result => assert.equal(result.ok, true, `write ${at}`),
      error => assert.match(error.message, /write failed/)
    );
    await settle();
    assert.equal((await ana.ops.reconcileMissions()).status, "done", `write ${at}`);
    assert.deepEqual(outcome(server), outcome(whole.server), `after a failure at write ${at}`);
  }
});

test("a GC dice figure typed at Start is not put back by a repair over a die spent since", async () => {
  const { server, ana, start } = table();
  // The write just after the pool's fails once, and a die is spent before the step runs again.
  const write = server.write.bind(server);
  let after = false,
    failed = false;
  server.write = (kind, detail) => {
    if (after && !failed) {
      failed = true;
      server.gcDice.value -= 1;
      throw new Error(`write failed: ${kind}`);
    }
    if (kind === "gcDice") after = true;
    return write(kind, detail);
  };
  await start({ gcDice: 9 }).catch(error => assert.match(error.message, /write failed/));
  await settle();
  assert.equal(failed, true);
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.equal(server.settings.mission.pending, null, "the Start finished");
  assert.equal(server.gcDice.value, 8, "the die spent after Start set the pool is kept");
});

test("a repair does not show a page that is no longer the mission's Briefing", async () => {
  const { server, ana, start } = table();
  // The write just before the Briefing is shown fails; meanwhile the GC makes another page the Briefing.
  const write = server.write.bind(server);
  let failed = false;
  server.write = (kind, detail) => {
    if (kind === "briefing" && !failed) {
      failed = true;
      server.briefingPage = "other";
      throw new Error(`write failed: ${kind}`);
    }
    return write(kind, detail);
  };
  await start().catch(error => assert.match(error.message, /write failed/));
  await settle();
  assert.equal(failed, true);
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.equal(server.settings.mission.pending, null, "the Start finished");
  assert.equal(server.shown, undefined, "the old page is not shown to players");
});

test("an unticked GC dice line leaves the pool exactly as it is; the Briefing is shown by default", async () => {
  const { server, start } = table();
  assert.equal((await start({ skip: { gcDice: true } })).ok, true);
  assert.deepEqual(server.gcDice, { current: true, value: 7, caliber: 3 });
  assert.equal(server.shown, "paper:brief");
});

test("the period that will not start abandons the Start with nothing changed", async () => {
  const { server, start } = table();
  server.refusePeriod = true;
  const result = await start();
  assert.equal(result.ok, false);
  assert.equal(result.status, "refused");
  assert.match(result.message, /^Paper Moon did not start; nothing changed\./);
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.settings.mission.missionId, "cold");
  assert.equal(server.journals.get("paper").record.state, "planned");
  assert.deepEqual(server.messages, {});
});

test("a character busy as the mission period starts abandons the Start with nothing changed", async () => {
  // The period service itself, with its locks: another client is inside a transaction on one of the characters.
  const locked = await installLockedWorld();
  const { startUsagePeriod } = await import("../module/services/periods.mjs");
  const missionPeriod = () => game.settings.get("spycraft2", "usagePeriods").mission;
  try {
    const { server, start } = table();
    server.startPeriodWith = () => startUsagePeriod("mission");
    const before = missionPeriod();
    const free = locked.hold(locked.actors[1]);
    const result = await start();
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.status, "refused");
    assert.equal(
      result.message,
      "Paper Moon did not start; nothing changed. Gannet: a resource transaction is in progress. Try again in a moment."
    );
    assert.equal(missionPeriod(), before, "no mission period started");
    assert.equal(server.settings.mission.pending, null);
    assert.equal(server.settings.mission.missionId, "cold", "the mission before is still the one held");
    assert.equal(server.journals.get("paper").record.state, "planned");
    assert.deepEqual(server.messages, {});
    assert.deepEqual(locked.world.notices, [], "said once, by the Start itself");
    // Once the character is free, Start can be pressed again and goes through.
    free();
    const again = await start();
    assert.equal(again.ok, true, again.message);
    assert.notEqual(missionPeriod(), before);
    assert.equal(server.settings.mission.state, "active");
  } finally {
    locked.restore();
  }
});

test("another mission in play refuses the Start before anything is written", async () => {
  const { server, start } = table();
  Object.assign(server.settings.mission, { state: "ended", ended: true });
  const result = await start();
  assert.equal(result.status, "refused");
  assert.equal(result.message, "Cold Lantern is still in play. Wrap it up first, then Start Paper Moon.");
  assert.equal(server.writes.length, 0);
});

test("a line of the preview that changed while it was open refuses with a fresh digest; a tick does not", async () => {
  const { server, start, digest } = table();
  const shown = digest();
  server.agents.kestrel.targeted = true;
  const refused = await start({}, { digest: shown });
  assert.equal(refused.status, "changed");
  assert.equal(refused.digest, digest());
  assert.equal(server.writes.length, 0);
  // The GC's own ticks are sent as choices and never read as a change.
  const ticked = await start({ season: false, map: false, setClock: false });
  assert.equal(ticked.ok, true);
  assert.deepEqual(server.settings.campaign, { seasonId: "s1", qualities: [] });
  assert.equal(server.map, null);
  assert.deepEqual(server.clock, d(1962, 3, 15, 9));
});

test("an agent deleted between the rolls and the writes is skipped with a chat line", async () => {
  const { server, host, start } = table();
  const roll = host.roll;
  host.roll = async formula => {
    if (formula === "1d4") delete server.agents.gannet;
    return roll(formula);
  };
  const result = await start();
  assert.equal(result.ok, true);
  assert.equal(server.messages["gone:gannet"].kind, "agentSkipped");
  assert.equal("liquidation:gannet" in server.messages, false);
  assert.deepEqual(server.settings.mission.scriptedEvents, []);
  assert.equal(server.agents.tinker.care.i1.healed, true);
  assert.deepEqual(
    server.messages.gcNote.agents.filter(agent => agent.skipped).map(agent => agent.id),
    ["gannet"]
  );
});

test("an agent that cannot be written stops the Start; Skip this agent sets it aside and finishes", async () => {
  const { server, ana, start } = table();
  server.brokenAgent = "gannet";
  const failed = await start();
  assert.equal(failed.status, "failed");
  assert.equal(failed.step, "agents");
  assert.equal(server.settings.mission.pending.failed.step, "agents");
  assert.equal(typeof failed.run, "string", "the refusal names the run a skip must answer");
  const report = await ana.ops.reconcileMissions({ skip: "step", failure: { run: failed.run, step: failed.step } });
  assert.equal(report.status, "done");
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.agents.gannet.liquidationMissions, 1, "Gannet was not written");
  assert.equal(server.messages["gone:gannet"].kind, "agentSkipped");
  assert.equal(server.agents.kestrel.liquidationMissions, 0);
  assert.equal(server.agents.tinker.care.i1.healed, true);
  assert.equal("gcNote" in server.messages, true);
});

test("a rolled healing time stands when the healing note is pressed: the next Start rolls nothing", async () => {
  // The first Start rolled 4; its Undo note put the missions back and kept the healing time.
  const { server, start } = table({
    agents: {
      tinker: {
        name: "Tinker",
        level: 3,
        targeted: false,
        liquidationMissions: 0,
        downtimeFrom: null,
        care: { i1: { healingTotal: 4 } },
        injuries: { i1: "broken limb" }
      }
    },
    rolls: { "1d20": 20, "1d4": 1 }
  });
  assert.equal((await start()).ok, true);
  assert.deepEqual(server.rolled, ["1d20"]);
  assert.deepEqual(server.agents.tinker.care.i1, { healingTotal: 4, missions: 1 });
  assert.equal("healingTime:tinker:i1" in server.messages, false);
  assert.deepEqual(server.settings.mission.scriptedEvents, []);
});

test("the GC's dice are sized once: running the dice step again changes nothing", async () => {
  const { server, start } = table({ gcDice: { current: true, value: 1, caliber: 4 } });
  assert.equal((await start()).ok, true);
  assert.deepEqual(server.gcDice, { current: true, value: 0, caliber: 2, caliberShortfall: 3 });
  const writes = server.writes.filter(write => write.kind === "gcDice").length;
  assert.equal(writes, 1);
});

test("a GC die spent while Start runs is kept: the dice are sized from the pool at the write", async () => {
  const { server, start } = table();
  // Between the step reading the pool (7) and its write, the GC spends one.
  server.beforeDiceWrite = pool => {
    pool.value = 6;
    server.beforeDiceWrite = null;
  };
  assert.equal((await start()).ok, true);
  assert.deepEqual(server.gcDice, { current: true, value: 4, caliber: 2, caliberShortfall: 0 });
});

test("Skip the rest before the mission is adopted finishes cleanly: no dice sized, nothing announced", async () => {
  const { server, ana, start } = table();
  server.brokenPeriod = true;
  const failed = await start();
  assert.equal(failed.status, "failed");
  assert.equal(failed.step, "period");
  const report = await ana.ops.reconcileMissions({ skip: "rest", failure: { run: failed.run, step: failed.step } });
  assert.equal(report.status, "done");
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual(server.gcDice, { current: true, value: 7, caliber: 3 });
  assert.deepEqual(server.messages, {});
});

test("Skip this agent on an agent already written keeps them written, with their Undo entry", async () => {
  const { server, ana, start } = table();
  // Gannet's write lands, and the step stops right after it, twice (the step is tried again once by itself).
  server.failAfterAgent = { id: "gannet", times: 2 };
  const failed = await start();
  assert.equal(failed.status, "failed");
  assert.equal(failed.step, "agents");
  assert.equal(server.agents.gannet.liquidationMissions, 2, "the write had landed");
  const report = await ana.ops.reconcileMissions({ skip: "step", failure: { run: failed.run, step: failed.step } });
  assert.equal(report.status, "done");
  assert.equal("gone:gannet" in server.messages, false, "Gannet is not reported as left alone");
  assert.equal(
    server.journals.get("paper").record.scriptedEvents.filter(event => event.actor === "gannet").length,
    1,
    "Gannet's Marked for Death event is on the record once"
  );
  assert.equal(
    server.messages.undoLiquidation.agents.some(agent => agent.id === "gannet"),
    true,
    "the liquidation Undo note covers Gannet"
  );
});

test("Skip the rest after an agent's write landed: the GC's note names that agent to check by hand", async () => {
  const { server, ana, start } = table();
  server.failAfterAgent = { id: "gannet", times: 2 };
  const failed = await start();
  assert.equal(failed.step, "agents");
  const report = await ana.ops.reconcileMissions({ skip: "rest", failure: { run: failed.run, step: failed.step } });
  assert.equal(report.status, "done");
  const note = server.messages.gcNote.agents;
  assert.equal(note.find(agent => agent.id === "gannet").unfinished, true, "Gannet may be partly written");
  assert.equal(note.find(agent => agent.id === "kestrel").unfinished, false, "Kestrel was finished before Gannet");
  assert.equal(
    (server.messages.undoLiquidation?.agents ?? []).some(agent => agent.id === "gannet"),
    false,
    "an unfinished agent is on no Undo note, and the GC's note says so"
  );
});

test("a roll message that will not post: Skip gives the message up and keeps the agent written and undoable", async () => {
  const { server, ana, start } = table();
  server.brokenMessage = "liquidation:gannet";
  const failed = await start();
  assert.equal(failed.status, "failed");
  assert.equal(failed.step, "agents");
  const report = await ana.ops.reconcileMissions({ skip: "step", failure: { run: failed.run, step: failed.step } });
  assert.equal(report.status, "done");
  assert.equal(server.agents.gannet.liquidationMissions, 2);
  assert.equal("gone:gannet" in server.messages, false);
  assert.equal(
    server.messages.undoLiquidation.agents.some(agent => agent.id === "gannet"),
    true
  );
  assert.equal(server.messages.gcNote.agents.find(agent => agent.id === "gannet").unposted, true);
});

test("a healing time recorded after the roll stands, and the superseded roll is not announced", async () => {
  const { server, start } = table();
  server.beforeAgentWrite = (id, agent) => {
    if (id === "tinker") agent.care.i1 = { ...agent.care.i1, healingTotal: 2 };
  };
  assert.equal((await start()).ok, true);
  assert.equal(server.agents.tinker.care.i1.healingTotal, 2);
  assert.equal("healingTime:tinker:i1" in server.messages, false);
  // The GC's note is given what went on the agent (2), not the roll that was planned (4).
  assert.equal(server.messages.gcNote.agents.find(agent => agent.id === "tinker").applied.care.i1.healingTotal, 2);
});

test("a downtime day moved between the plan and the write is kept, with the healing counted from the old day", async () => {
  const { server, start } = table();
  const moved = { year: 1999, month: 1, day: 1 };
  server.beforeAgentWrite = (id, agent) => {
    if (id === "tinker") agent.downtimeFrom = moved;
  };
  const whole = table();
  assert.equal((await whole.start()).ok, true);
  assert.notDeepEqual(whole.server.agents.tinker.downtimeFrom, moved, "Start would have moved Tinker's day");
  assert.equal((await start()).ok, true);
  assert.deepEqual(server.agents.tinker.downtimeFrom, moved);
  const applied = server.messages.gcNote.agents.find(agent => agent.id === "tinker").applied;
  assert.equal("downtimeFrom" in applied, false);
  assert.deepEqual(applied.care, {});
  // Nothing of Tinker's healing was written, so the healing Undo note does not list them.
  assert.equal(
    (server.messages.undoHealing?.agents ?? []).some(agent => agent.id === "tinker"),
    false
  );
});

test("a Start interrupted before the mission is adopted does not go on with a plan that changed meanwhile", async () => {
  const { server, ana, start } = table();
  server.brokenPeriod = true;
  const failed = await start();
  assert.equal(failed.step, "period");
  const period = server.period;
  // While it is stopped, someone corrects Tinker's downtime day: the confirmed preview no longer holds.
  server.agents.tinker.downtimeFrom = { year: 1962, month: 9, day: 28 };
  server.brokenPeriod = false;
  const report = await ana.ops.reconcileMissions();
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.journals.get("paper").record.state, "planned", JSON.stringify(report));
  assert.equal(server.period, period, "the mission period did not move for a start that was given up");
  assert.deepEqual(server.agents.tinker.downtimeFrom, { year: 1962, month: 9, day: 28 });
  assert.equal("card" in server.messages, false);
});

test("a liquidation count corrected before the rolls are stored is kept, with no event and no roll announced", async () => {
  const { server, start } = table();
  // After the plan was adopted, someone corrects Gannet's count: the roll was against a target that no longer holds.
  server.beforeRolls = (id, agent) => {
    if (id === "gannet") agent.liquidationMissions = 5;
  };
  const done = await start();
  assert.equal(done.ok, true, JSON.stringify(done));
  assert.equal(server.agents.gannet.liquidationMissions, 5, "the correction stands");
  assert.deepEqual(
    (server.settings.mission.scriptedEvents ?? []).filter(event => event.source === "liquidation"),
    []
  );
  assert.equal("liquidation:gannet" in server.messages, false);
  assert.equal(
    (server.messages.undoLiquidation?.agents ?? []).some(agent => agent.id === "gannet"),
    false
  );
  assert.equal(server.agents.kestrel.liquidationMissions, 0, "Kestrel's reset still went on");
});

test("an event saved before the step stopped is taken back when a correction then keeps the count", async () => {
  const { server, ana, start } = table();
  // Gannet's Marked for Death event is saved, then every checkpoint after it fails until the test lets them through.
  let blocking = true,
    fails = 0;
  const write = server.write.bind(server);
  server.write = (kind, detail) => {
    const mission = server.settings.mission;
    if (
      blocking &&
      kind === "setting" &&
      mission?.scriptedEvents?.some(event => event.actor === "gannet") &&
      !mission.pending?.effects?.done?.includes("gannet")
    ) {
      fails += 1;
      throw new Error("write failed: checkpoint");
    }
    return write(kind, detail);
  };
  // Recording the failure fails too, so the call itself may throw; the repair below finishes it either way.
  await start().catch(error => assert.match(error.message, /write failed/));
  assert.ok(fails > 0, "the event was saved and the checkpoint after it failed");
  blocking = false;
  // Meanwhile someone corrects Gannet's count: the roll was against a target that no longer holds.
  server.agents.gannet.liquidationMissions = 5;
  await settle();
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.equal(server.agents.gannet.liquidationMissions, 5);
  assert.equal(
    server.settings.mission.scriptedEvents.some(event => event.actor === "gannet"),
    false,
    "no Marked for Death event from a roll that did not count"
  );
  assert.equal("liquidation:gannet" in server.messages, false);
});

test("the digest is of the lines shown with the GC's ticks: a change to a ticked line refuses", async () => {
  const { server, start, digest } = table();
  const choices = { setClock: false };
  assert.notEqual(digest(choices), digest(), "the ticks change what the GC saw");
  // The default digest no longer stands for what a GC with these ticks saw.
  assert.equal((await start(choices, { digest: digest() })).status, "changed");
  assert.equal(server.writes.length, 0);
  assert.equal((await start(choices)).ok, true);
});

test("an injury removed while Start was stopped gets no healing", async () => {
  const { server, start } = table();
  // Tinker's injury goes before Tinker is written.
  server.beforeAgentWrite = id => {
    if (id === "tinker") delete server.agents.tinker.injuries.i1;
  };
  assert.equal((await start()).ok, true);
  assert.deepEqual(server.agents.tinker.care.i1, {}, "no care written for the removed injury");
  assert.equal(
    Object.keys(server.messages).some(key => key.startsWith("healingTime:tinker")),
    false
  );
});

test("an injury's count set by hand before the rolls are stored is kept, not counted twice", async () => {
  const { server, start } = table();
  // After the plan was adopted, someone counts Tinker's healing by hand.
  server.beforeRolls = (id, agent) => {
    if (id === "tinker") agent.care.i1 = { ...agent.care.i1, missions: 2 };
  };
  assert.equal((await start()).ok, true);
  assert.equal(server.agents.tinker.care.i1.missions, 2, "the hand count stands");
  const tinker = server.messages.gcNote.agents.find(agent => agent.id === "tinker");
  assert.deepEqual(tinker.applied.care ?? {}, {});
});

test("a mission dated by year only still counts downtime from the first day the clock is set to", async () => {
  const { server, start } = table();
  server.journals.get("paper").record.date = d(1963);
  assert.equal((await start()).ok, true);
  assert.deepEqual(server.clock, d(1963, 1, 1));
  // Moved from 15 March 1962 to 1 January 1963: 1 for the mission and 9 full months.
  assert.deepEqual(server.agents.tinker.care.i1, { healingTotal: 4, missions: 10, healed: true });
  assert.deepEqual(server.agents.tinker.downtimeFrom, { year: 1963, month: 1, day: 1 });
});

test("a Briefing replaced before Start's first write is not shown: the confirmed page goes with the choices", async () => {
  const { server, start } = table();
  // The GC confirmed with "brief" as the Briefing; another page became the Briefing before the record was written.
  server.briefingPage = "other";
  assert.equal((await start({ briefingPageId: "brief" })).ok, true);
  assert.equal(server.shown, undefined, "neither page is shown to players");
});
