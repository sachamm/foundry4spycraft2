import test from "node:test";
import assert from "node:assert/strict";
import {
  ACK_TIMEOUT_MS,
  LEASE_MS,
  MIRROR_DELAY_MS,
  OP_QUERY,
  OP_RESULT_QUERY,
  RESULT_POLL_TRIES,
  RESULT_POLL_MS,
  digestOf,
  dottedKeys,
  leaseStale,
  patched,
  registerMissionEffect,
  registerMissionOp,
  splitMissionSetting
} from "../module/apps/gc/missions/ops-core.mjs";
import { makeServer, settle } from "./lib/missions-ops-world.mjs";

class Refusal extends Error {
  name = "Refusal";
}

/** A registry of sample operations: field edits, a dialog operation, a simple transition and a Start-like one. */
function sampleRegistries(server) {
  const ops = new Map(),
    effects = new Map();
  const into = { into: ops };
  registerMissionOp(
    "addObjective",
    {
      writes: ["mission", "journal"],
      apply: (current, { title }) => {
        if (!current.record) throw new Refusal("No such mission.");
        return { record: { objectives: [...(current.record.objectives ?? []), title] } };
      }
    },
    into
  );
  registerMissionOp(
    "rename",
    { writes: ["mission", "journal"], apply: (current, { name }) => ({ name, result: current.name }) },
    into
  );
  registerMissionOp(
    "setCaliber",
    { writes: ["mission"], apply: (current, { caliber }) => ({ record: { caliber } }) },
    into
  );
  registerMissionOp(
    "setSeason",
    {
      writes: ["campaign", "seasons"],
      apply: (current, { id, name }) => ({ campaign: { seasonId: id }, seasons: { [id]: { name } } })
    },
    into
  );
  registerMissionOp(
    "dropQuality",
    {
      writes: ["campaign", "seasons"],
      apply: (current, { id }) => ({
        campaign: { obsolete: undefined },
        seasons: { [id]: undefined, s9: { name: "New" } }
      })
    },
    into
  );
  registerMissionOp(
    "reorder",
    {
      writes: ["mission", "journal", "campaign"],
      apply: (current, { other }) => ({
        record: { order: 2 },
        journals: { [other]: { record: { order: 1 }, name: "Paper Moon (first)" } },
        campaign: { reordered: true }
      })
    },
    into
  );
  // A step that can be held open (a frozen console), then uses the tool the test names.
  registerMissionOp(
    "slow",
    {
      writes: ["mission"],
      apply: (current, { call }) => ({ pending: { call, run: "forged", by: "forged" } }),
      steps: [
        {
          id: "work",
          run: async (state, tools) => {
            await server.gate;
            const { call } = state.setting.pending;
            if (call === "writeRecord") await tools.writeRecord({ caliber: server.caliber });
            else if (call === "abandon") await tools.abandon("gave up");
            else if (call === "twoJournals")
              await tools.world.updateJournals([
                { id: "cold", folderId: "shelf" },
                { id: "paper", folderId: "shelf" }
              ]);
            else if (call === "forge") await tools.patchPending({ run: "forged", by: "forged", op: "forged", note: 1 });
            else await tools.mirror();
          }
        }
      ]
    },
    into
  );
  registerMissionOp(
    "noteNow",
    { writes: ["mission", "journal"], apply: (current, { note }) => ({ record: { note }, mirror: "now" }) },
    into
  );
  registerMissionOp("damage", { writes: ["mission"], apply: () => ({ record: { objectives: "not a list" } }) }, into);
  registerMissionOp(
    "nameWithDot",
    { writes: ["mission"], apply: () => ({ record: { names: { "Actor.a1": "Rook" } } }) },
    into
  );
  const endLines = current => [`Caliber ${current.record?.caliber ?? 1}`, ...(current.record?.objectives ?? [])];
  registerMissionOp(
    "end",
    {
      writes: ["mission", "sceneState"],
      digest: current => digestOf(endLines(current)),
      changed: current => `Now: ${endLines(current).join(", ")}. Look again, then confirm.`,
      apply: (current, { endDate }) => ({
        record: { state: "ended", endDate },
        pending: {
          then: [
            { setting: "sceneState", patch: { storySceneId: null } },
            { field: { uuid: "Actor.rook", path: "downtimeFrom", value: endDate, expect: "start-day" } },
            { effect: "moveFolder", args: { folderId: "filed" } }
          ]
        }
      })
    },
    into
  );
  registerMissionEffect(
    "moveFolder",
    async ({ folderId }, tools) => {
      const { journalId } = tools.read();
      if (tools.world.journal(journalId)?.folderId !== folderId)
        await tools.world.updateJournals([{ id: journalId, folderId }]);
    },
    { into: effects }
  );
  // Start, in the order plan 4.2 gives: period (not idempotent), the new record with `then`, `then`, the rolls
  // stored before anything depends on them, each agent, the notes.
  registerMissionOp(
    "start",
    {
      label: () => "Start",
      writes: ["mission", "journal", "sceneState"],
      adopts: true,
      apply: (current, { agents }) => {
        if (current.inPlay) throw new Refusal("That mission is already in play.");
        return { pending: { beforePeriod: server.period, choices: { agents } } };
      },
      steps: [
        {
          id: "period",
          done: state => server.period !== state.setting.pending.beforePeriod,
          run: async () => {
            server.write("period", {});
            server.period += 1;
          }
        },
        {
          id: "record",
          done: state => state.setting.missionId === state.journalId,
          run: async (state, tools) =>
            tools.adopt(
              state.journalId,
              { ...state.record, state: "active", periodKey: server.period },
              { then: [{ setting: "sceneState", patch: { storySceneId: "intel" } }] }
            )
        },
        { id: "then", idempotent: true, run: (state, tools) => tools.doThen() },
        {
          id: "rolls",
          done: state => Boolean(state.setting.pending.effects),
          run: async (state, tools) => {
            const rolls = Object.fromEntries(state.setting.pending.choices.agents.map(id => [id, server.roll(id)]));
            await tools.patchPending({ effects: { rolls, done: [], posted: [], skipped: [] } });
          }
        },
        {
          id: "agents",
          run: async (state, tools) => {
            const stored = () => tools.read().setting.pending.effects;
            for (const id of state.setting.pending.choices.agents) {
              if (!stored().done.includes(id)) {
                if (server.broken === id) throw new Error(`${id}: cannot write`);
                await tools.world.writeField({ uuid: `Actor.${id}`, path: "liquidation", value: stored().rolls[id] });
                await tools.patchPending({ effects: { ...stored(), done: [...stored().done, id] } });
              }
              // The stored roll is posted once: `posted` is written after the message, which is keyed by agent.
              if (!stored().posted.includes(id) && !stored().skipped.includes(id)) {
                await tools.world.post(`roll:${id}`, stored().rolls[id]);
                await tools.patchPending({ effects: { ...stored(), posted: [...stored().posted, id] } });
              }
            }
          },
          skip: async (state, tools) => {
            const stored = tools.read().setting.pending.effects;
            await tools.patchPending({
              effects: {
                ...stored,
                done: [...stored.done, server.broken],
                skipped: [...stored.skipped, server.broken]
              }
            });
            server.broken = null;
          }
        },
        { id: "notes", idempotent: true, run: (state, tools) => tools.world.post("gc-note", "started") }
      ]
    },
    into
  );
  return { ops, effects };
}

function table({ users = ["ana"], inPlay = true, time } = {}) {
  const record = { name: "Cold Lantern", state: "active", objectives: [], caliber: 2 };
  const server = makeServer({
    users,
    time,
    mission: inPlay ? { ...record, missionId: "cold", rev: 3, pending: null } : {},
    journals: {
      ...(inPlay ? { cold: { name: "Cold Lantern", record: { ...record, mirrorOf: 3 } } } : {}),
      paper: { name: "Paper Moon", record: { name: "Paper Moon", state: "planned", objectives: ["Find the manifest"] } }
    }
  });
  server.period = 7;
  server.rolls = 0;
  // A roll made and lost before it was stored is made again: nobody saw it. So the value depends on the agent only.
  server.roll = id => (server.rolls += 1) && { rook: 11, tinker: 12 }[id];
  server.messages = {};
  server.broken = null;
  const registries = sampleRegistries(server);
  const world = {
    async post(key, value) {
      server.write("message", { key });
      server.messages[key] = value;
    }
  };
  const clients = Object.fromEntries(users.map(id => [id, server.client(id, { registries, world })]));
  return { server, registries, ...clients };
}
/** The GC's answer to the failure now shown: the choice, and which failure it answers. */
const choice = (server, skip) => ({
  skip,
  failure: { run: server.settings.mission.pending?.run, step: server.settings.mission.pending?.failed?.step ?? null }
});
/** Everything a run leaves behind, without the lease times. */
const outcome = server => ({
  settings: server.settings,
  journals: [...server.journals.values()],
  flags: server.flags,
  messages: server.messages,
  period: server.period
});

test("a lease is stale when it was written before this launch or not renewed for ten seconds", () => {
  assert.equal(leaseStale({ at: 5000 }, 5000), false);
  assert.equal(leaseStale({ at: 5000 }, 5000 + LEASE_MS), false);
  assert.equal(leaseStale({ at: 5000 }, 5001 + LEASE_MS), true);
  // Server time restarts with the world, so a lease from the last launch reads as far ahead.
  assert.equal(leaseStale({ at: 900000 }, 4000), true);
  assert.equal(leaseStale({ at: 4900 }, 4000), false);
  assert.equal(leaseStale({}, 4000), true);
  assert.equal(leaseStale(null, 4000), true);
  assert.equal(leaseStale({ at: null }, 4000), true, "null is not time zero");
  assert.equal(leaseStale({ at: "" }, 4000), true);
});

test("the setting splits into its record and envelope, digests are stable, and dotted keys are found", () => {
  assert.deepEqual(splitMissionSetting({ name: "A", missionId: "j", rev: 4, pending: { op: "end" } }), {
    record: { name: "A" },
    missionId: "j",
    rev: 4,
    pending: { op: "end" }
  });
  assert.deepEqual(splitMissionSetting(undefined), { record: {}, missionId: null, rev: 0, pending: null });
  assert.equal(digestOf([{ b: 1, a: 2 }, "x"]), digestOf([{ a: 2, b: 1 }, "x"]));
  assert.notEqual(digestOf(["Caliber 2"]), digestOf(["Caliber 3"]));
  assert.deepEqual(dottedKeys({ a: { "Actor.x": 1 }, list: [{ "b.c": 2 }], fine: 3 }), [
    "a > Actor.x",
    "list[0] > b.c"
  ]);
  assert.deepEqual(patched({ a: 1, b: 2 }, { b: undefined, c: 3 }), { a: 1, c: 3 });
});

test("an operation must be named once and say what it writes", () => {
  const into = { into: new Map() };
  registerMissionOp("a", { apply: () => ({}), writes: ["mission"] }, into);
  assert.throws(() => registerMissionOp("a", { apply: () => ({}), writes: ["mission"] }, into), /already/);
  assert.throws(() => registerMissionOp("b", { apply: () => ({}) }, into), /writes/);
  assert.throws(() => registerMissionOp("c", { apply: () => ({}), writes: ["actors"] }, into), /writes/);
  assert.throws(() => registerMissionOp("d", { writes: ["mission"] }, into), /apply/);
});

test("a field operation on the mission in play writes the setting, bumps rev and mirrors two seconds later", async () => {
  const { server, ana } = table();
  const result = await ana.ops.missionOp("addObjective", { title: "Tail the courier" });
  assert.deepEqual(result, { ok: true, status: "done", result: null, rev: 4 });
  assert.deepEqual(server.settings.mission.objectives, ["Tail the courier"]);
  assert.equal(server.settings.mission.missionId, "cold");
  assert.equal(server.journals.get("cold").record.mirrorOf, 3, "the journal is not written at once");
  await ana.ops.missionOp("addObjective", { title: "Photograph the ledger" });
  await server.advance(MIRROR_DELAY_MS - 1);
  assert.equal(server.journals.get("cold").record.mirrorOf, 3);
  await server.advance(1);
  const journal = server.journals.get("cold");
  assert.equal(journal.record.mirrorOf, 5);
  assert.deepEqual(journal.record.objectives, ["Tail the courier", "Photograph the ledger"]);
  assert.equal(server.writes.filter(write => write.kind === "journals").length, 1, "two writes share one mirror");
});

test("a mission not in play is written to its own journal and never to the setting", async () => {
  const { server, ana } = table();
  const result = await ana.ops.missionOp("addObjective", { journalId: "paper", title: "Meet Gannet" });
  assert.equal(result.ok, true);
  assert.deepEqual(server.journals.get("paper").record.objectives, ["Find the manifest", "Meet Gannet"]);
  assert.equal(server.settings.mission.rev, 3);
  assert.equal("mirrorOf" in server.journals.get("paper").record, false);
});

test("two GCs adding an objective at the same moment keep both rows", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  const [first, second] = await Promise.all([
    ben.ops.missionOp("addObjective", { title: "Ben's row" }),
    ana.ops.missionOp("addObjective", { title: "Ana's row" })
  ]);
  assert.equal(first.ok && second.ok, true);
  assert.deepEqual([...server.settings.mission.objectives].sort(), ["Ana's row", "Ben's row"]);
  assert.equal(server.settings.mission.rev, 5);
  assert.ok(
    server.writes.every(write => write.by === "ana"),
    "only the lead writes"
  );
});

test("rename writes the journal's name and the record's copy; the mirror never writes the name", async () => {
  const { server, ana } = table();
  const result = await ana.ops.missionOp("rename", { name: "Cold Lamp" });
  assert.equal(result.result, "Cold Lantern");
  assert.equal(server.journals.get("cold").name, "Cold Lamp");
  assert.equal(server.settings.mission.name, "Cold Lamp");
  server.journals.get("cold").name = "Renamed by hand";
  await ana.ops.mirror();
  assert.equal(server.journals.get("cold").name, "Renamed by hand");
  assert.equal(server.journals.get("cold").record.name, "Cold Lamp");
  await ana.ops.missionOp("rename", { journalId: "paper", name: "Paper Sun" });
  assert.deepEqual(
    [server.journals.get("paper").name, server.journals.get("paper").record.name],
    ["Paper Sun", "Paper Sun"]
  );
});

test("season and campaign writes patch their settings", async () => {
  const { server, ana } = table();
  server.settings.campaign = { qualities: ["q"] };
  await ana.ops.missionOp("setSeason", { id: "s2", name: "Winter" });
  assert.deepEqual(server.settings.campaign, { qualities: ["q"], seasonId: "s2" });
  assert.deepEqual(server.settings.seasons, { s2: { name: "Winter" } });
});

test("a record the model refuses is written marked damaged; a dotted key is an error", async () => {
  const { server, ana } = table();
  await ana.ops.missionOp("damage");
  assert.equal(server.settings.mission.damaged, true);
  await assert.rejects(ana.ops.missionOp("nameWithDot"), /may not contain a dot: names > Actor\.a1/);
  assert.equal("names" in server.settings.mission, false);
});

test("a refusal and an unknown operation", async () => {
  const { server, ana } = table();
  const refused = await ana.ops.missionOp("addObjective", { journalId: "gone", title: "x" });
  assert.deepEqual(refused, { ok: false, status: "refused", message: "No such mission." });
  await assert.rejects(ana.ops.missionOp("nope"), /Unknown mission operation/);
  server.users.get("ana").isGM = false;
  assert.equal((await ana.ops.missionOp("addObjective", { title: "x" })).status, "refused");
});

test("a dialog operation is refused only when a line it showed changed, and names the change", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  const shown = digestOf(["Caliber 2"]);
  // A write that changes no shown line does not refuse.
  await ana.ops.missionOp("rename", { name: "Cold Lamp" });
  await ana.ops.missionOp("setCaliber", { caliber: 3 });
  const refused = await ben.ops.missionOp("end", { endDate: "day-9" }, { digest: shown });
  assert.equal(refused.status, "changed");
  assert.equal(refused.message, "Now: Caliber 3. Look again, then confirm.");
  assert.equal(refused.digest, digestOf(["Caliber 3"]));
  assert.equal(server.settings.mission.state, "active");
  await assert.rejects(ana.ops.missionOp("end", { endDate: "day-9" }), /needs the digest/);
  const done = await ben.ops.missionOp("end", { endDate: "day-9" }, { digest: refused.digest });
  assert.equal(done.ok, true);
});

test("a transition writes the setting first with pending, does its remaining writes, mirrors and clears pending", async () => {
  const { server, ana } = table();
  server.flags["Actor.rook:downtimeFrom"] = "start-day";
  const result = await ana.ops.missionOp("end", { endDate: "day-9" }, { digest: digestOf(["Caliber 2"]) });
  assert.equal(result.ok, true);
  const first = server.writes[0];
  assert.deepEqual([first.kind, first.key], ["setting", "mission"]);
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.settings.mission.state, "ended");
  assert.equal(server.settings.sceneState.storySceneId, null);
  assert.equal(server.flags["Actor.rook:downtimeFrom"], "day-9");
  const journal = server.journals.get("cold");
  assert.deepEqual([journal.folderId, journal.record.state, journal.record.mirrorOf], ["filed", "ended", 4]);
  assert.equal(server.timers.length, 0, "no mirror or lease timer is left");
});

test("compare-and-set leaves alone an anchor that no longer reads the expected value", async () => {
  const { server, ana } = table();
  server.flags["Actor.rook:downtimeFrom"] = "put back by a note";
  await ana.ops.missionOp("end", { endDate: "day-9" }, { digest: digestOf(["Caliber 2"]) });
  assert.equal(server.flags["Actor.rook:downtimeFrom"], "put back by a note");
});

async function uninterruptedStart() {
  const { server, ana } = table();
  const result = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
  assert.equal(result.ok, true);
  return server;
}

test("Start: the period moves once, the rolls are stored before use, and the previous mission is left whole", async () => {
  const server = await uninterruptedStart();
  assert.equal(server.period, 8);
  assert.equal(server.settings.mission.missionId, "paper");
  assert.equal(server.settings.mission.state, "active");
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual(server.flags, { "Actor.rook:liquidation": 11, "Actor.tinker:liquidation": 12 });
  assert.deepEqual(server.messages, { "roll:rook": 11, "roll:tinker": 12, "gc-note": "started" });
  assert.equal(server.journals.get("paper").record.mirrorOf, server.settings.mission.rev);
  assert.equal(server.journals.get("cold").record.state, "active", "Cold Lantern's journal keeps its record");
});

test("a failure after each write of a Start, then reconciliation, equals an uninterrupted run", async () => {
  const whole = await uninterruptedStart();
  const total = whole.writes.length;
  assert.ok(total > 10);
  // Write 1 is the setting with `pending`: when it fails nothing was begun, and nothing changes.
  const untouched = table();
  untouched.server.failAt = 1;
  await assert.rejects(untouched.ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] }));
  await untouched.ana.ops.reconcileMissions();
  assert.deepEqual(outcome(untouched.server), outcome(table().server));
  for (let at = 2; at <= total; at += 1) {
    const { server, ana } = table();
    server.failAt = at;
    const run = ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
    await run.then(
      result => assert.equal(result.ok, true, `write ${at}: a failed step is retried once`),
      error => assert.match(error.message, /write failed/)
    );
    // The lead repairs its own thrown operation at once; a relaunch runs reconciliation again and finds nothing.
    await settle();
    const report = await ana.ops.reconcileMissions();
    assert.equal(report.status, "done", `write ${at}`);
    assert.deepEqual(outcome(server), outcome(whole), `after a failure at write ${at}`);
  }
});

test("relaunch with two GCs: one repair, by the lead", async () => {
  const { server, ana } = table({ users: ["ana", "ben"] });
  // The Start stops at its agents step (the actor cannot be written, twice), and then the world goes down.
  server.broken = "rook";
  const stopped = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  assert.equal(stopped.status, "failed");
  const pendingAtCrash = structuredClone(server.settings.mission.pending);
  assert.deepEqual([pendingAtCrash.op, pendingAtCrash.failed.step], ["start", "agents"]);
  // Both clients load again, with fresh queues; the actor can be written now.
  const relaunched = table({ users: ["ana", "ben"] });
  Object.assign(relaunched.server.settings, structuredClone(server.settings));
  relaunched.server.journals = server.journals;
  relaunched.server.flags = server.flags;
  relaunched.server.period = server.period;
  relaunched.server.messages = server.messages;
  relaunched.server.time = 200; // a new launch: server time starts again
  const reports = await Promise.all([relaunched.ana.ops.reconcileMissions(), relaunched.ben.ops.reconcileMissions()]);
  assert.deepEqual(
    reports.map(report => report.status),
    ["done", "notLead"]
  );
  assert.equal(reports[0].repaired, "start");
  assert.ok(relaunched.server.writes.length > 0);
  assert.ok(relaunched.server.writes.every(write => write.by === undefined || write.by === "ana"));
  assert.deepEqual(relaunched.server.flags, { "Actor.rook:liquidation": 11 });
  assert.equal(relaunched.server.settings.mission.pending, null);
  assert.equal(relaunched.server.period, 8);
  assert.equal(relaunched.server.settings.mission.missionId, "paper");
});

test("a lead change mid-Start: the old lead finishes, the new lead waits, one operation", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  let release;
  const gate = new Promise(resolve => (release = resolve));
  const post = ana.world.post;
  ana.world.post = async (key, value) => {
    if (key === "roll:rook") await gate;
    return post(key, value);
  };
  const start = ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  await settle();
  assert.equal(server.settings.mission.pending.op, "start");
  // Foundry now names Ben the lead (Ana stays connected, as a GC who is no longer first).
  server.users = new Map([
    ["ben", server.users.get("ben")],
    ["ana", server.users.get("ana")]
  ]);
  assert.equal(server.leadId, "ben");
  const report = await ben.ops.reconcileMissions();
  assert.equal(report.status, "busy", "Ana's lease is live, so Ben does not repair");
  // A query to the old lead is answered "moved"; Ben's own operation waits for Ana's Start to finish.
  const moved = ana.ops.handleQuery({ id: "q1", name: "addObjective", args: {} }, { user: { id: "ben" } });
  assert.deepEqual([moved.status, moved.leadId], ["moved", "ben"]);
  const edit = ben.ops.missionOp("addObjective", { title: "Added during the start" });
  await settle();
  assert.deepEqual(server.settings.mission.objectives, ["Find the manifest"]);
  release();
  assert.equal((await start).ok, true);
  await server.advance(1000);
  assert.equal((await edit).ok, true);
  assert.equal(server.period, 8);
  assert.equal(server.rolls, 1);
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual(server.settings.mission.objectives, ["Find the manifest", "Added during the start"]);
  assert.ok(server.writes.filter(write => write.kind === "period").length === 1);
});

test("an abandoned lease is repaired by the timer, not before", async () => {
  const { server, ben } = table({ users: ["ben", "ana"] });
  // Ana (not the lead now) left a Start at its rolls step and her client hangs without disconnecting.
  server.period = 8;
  server.settings.mission = {
    ...server.journals.get("paper").record,
    state: "active",
    periodKey: 8,
    missionId: "paper",
    rev: 4,
    pending: {
      op: "start",
      journalId: "paper",
      by: "ana",
      at: server.time,
      step: 3,
      then: [],
      beforePeriod: 7,
      choices: { agents: ["rook"] }
    }
  };
  assert.equal((await ben.ops.reconcileMissions()).status, "busy");
  assert.equal(server.timers.length, 1, "one timer waits on the lease");
  assert.equal((await ben.ops.reconcileMissions()).status, "busy");
  assert.equal(server.timers.length, 1);
  await server.advance(LEASE_MS);
  assert.equal(server.settings.mission.pending.by, "ana");
  await server.advance(200);
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual(server.flags, { "Actor.rook:liquidation": 11 });
  assert.equal(server.period, 8, "the period is not started twice");
  assert.equal(server.timers.length, 0);
});

test("a pending operation whose GC disconnected is repaired at once by the new lead", async () => {
  const { server, ben } = table({ users: ["ana", "ben"] });
  server.settings.mission.pending = {
    op: "end",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [{ setting: "sceneState", patch: { storySceneId: null } }]
  };
  server.users.get("ana").active = false;
  const report = await ben.ops.usersChanged();
  assert.equal(report.repaired, "end");
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.settings.sceneState.storySceneId, null);
});

test("a pending operation nobody registered still has its remaining writes done", async () => {
  const { server, ana } = table();
  server.settings.mission.pending = {
    op: "fromANewerBuild",
    journalId: "cold",
    by: "zed",
    at: 1,
    step: 0,
    then: [{ setting: "campaign", patch: { seasonId: "s9" } }]
  };
  await ana.ops.reconcileMissions();
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.settings.campaign.seasonId, "s9");
});

test("a step that keeps failing is recorded after one retry, and the GC can skip it or the rest", async () => {
  const { server, ana } = table();
  server.broken = "rook";
  const failed = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
  assert.deepEqual([failed.ok, failed.status, failed.step], [false, "failed", "agents"]);
  assert.deepEqual(server.settings.mission.pending.failed, { step: "agents", message: "rook: cannot write", tries: 2 });
  assert.deepEqual(
    server.notices.filter(notice => notice.kind === "failed").map(notice => notice.step),
    ["agents"]
  );
  // Other operations do not run past an unfinished Start: they try it again first and report it.
  const blocked = await ana.ops.missionOp("addObjective", { title: "x" });
  assert.equal(blocked.status, "failed");
  // Skip this agent: into `done`, and the rest of the Start runs.
  const report = await ana.ops.reconcileMissions(choice(server, "step"));
  assert.equal(report.status, "done");
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual(server.flags, { "Actor.tinker:liquidation": 12 });
  assert.equal(server.messages["gc-note"], "started");

  const second = table();
  second.server.broken = "rook";
  await second.ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  const rest = await second.ana.ops.reconcileMissions(choice(second.server, "rest"));
  assert.equal(rest.status, "done");
  assert.equal(second.server.settings.mission.pending, null);
  assert.deepEqual(second.server.flags, {});
  assert.equal(second.server.messages["gc-note"], "started", "the idempotent steps still ran");
});

test("a field operation sent during a Start is acknowledged busy, then applied to the started mission", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  let release;
  const gate = new Promise(resolve => (release = resolve));
  const post = ana.world.post;
  ana.world.post = async (key, value) => {
    if (key === "gc-note") await gate;
    return post(key, value);
  };
  const start = ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  await settle();
  const acks = [];
  const edit = ben.ops.missionOp("addObjective", { title: "From Ben" }, { onStatus: ack => acks.push(ack) });
  await settle();
  assert.deepEqual(acks, [{ status: "busy", op: "start", step: "notes", journalId: "paper" }]);
  release();
  assert.equal((await start).ok, true);
  assert.equal((await edit).ok, true);
  assert.deepEqual(server.settings.mission.objectives, ["Find the manifest", "From Ben"]);
  assert.equal(server.settings.mission.missionId, "paper");
});

test("no acknowledgement gives noAnswer; Apply here runs locally and refuses setting writes while pending", async () => {
  const { server, ben } = table({ users: ["ana", "ben"] });
  server.unanswered.add("ana");
  const silent = await ben.ops.missionOp("addObjective", { title: "x" });
  assert.deepEqual([silent.ok, silent.status, silent.leadId], [false, "noAnswer", "ana"]);
  assert.equal(ACK_TIMEOUT_MS, 5000);
  const here = await ben.ops.missionOp("addObjective", { title: "Applied here" }, { applyHere: true });
  assert.equal(here.ok, true);
  assert.deepEqual(server.settings.mission.objectives, ["Applied here"]);
  assert.deepEqual(
    server.notices.filter(notice => notice.kind === "appliedHere").map(notice => notice.leadId),
    ["ana"]
  );
  server.settings.mission.pending = { op: "end", journalId: "cold", by: "ana", at: server.time, step: 0, then: [] };
  const refused = await ben.ops.missionOp("addObjective", { title: "y" }, { applyHere: true });
  assert.equal(refused.status, "pending");
  const season = await ben.ops.missionOp("setSeason", { id: "s3", name: "Thaw" }, { applyHere: true });
  assert.equal(season.status, "pending", "a write with two targets would need pending for itself");
  assert.equal(server.settings.mission.pending.op, "end");
});

test("the lead mirrors after another client's write, and a lead who leaves answers leadLeft", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  server.unanswered.add("ana");
  await ben.ops.missionOp("addObjective", { title: "Applied here" }, { applyHere: true });
  await server.advance(MIRROR_DELAY_MS);
  assert.equal(server.journals.get("cold").record.mirrorOf, 4);
  assert.equal(server.writes.at(-1).by, "ana", "the mirror is the lead's write");
  server.unanswered.clear();
  // Ana queues Ben's operation, then her browser closes before it runs.
  ana.ops.handleQuery = () => ({ status: "queued" });
  const sent = ben.ops.missionOp("addObjective", { title: "Lost" });
  await settle();
  server.users.get("ana").active = false;
  await ben.ops.usersChanged();
  const left = await sent;
  assert.deepEqual([left.status, left.uncertain], ["leadLeft", true]);
});

test("only a GC's query is run, and only a GC's result is taken", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  server.users.set("pat", { id: "pat", active: true, isGM: false });
  assert.equal(
    ana.ops.handleQuery({ id: "q", name: "addObjective", args: { title: "x" } }, { user: { id: "pat" } }).status,
    "refused"
  );
  assert.equal(
    ana.ops.handleQuery({ id: "q", name: "addObjective", args: { title: "x" } }, undefined).status,
    "refused"
  );
  assert.equal(ana.ops.handleQuery({ id: "q", name: "nope" }, { user: { id: "ben" } }).status, "refused");
  assert.equal(ben.ops.handleResult({ id: "unknown", result: {} }, { user: { id: "pat" } }), false);
  await settle();
  assert.deepEqual(server.settings.mission.objectives, []);
});

test("reconciliation mirrors a journal that is behind and reports a missing or stray one", async () => {
  const { server, ana } = table();
  server.settings.mission.rev = 9;
  server.journals.get("paper").record.state = "ended";
  const seen = [];
  ana.ops.onReconcile(report => seen.push(report.stray));
  const report = await ana.ops.reconcileMissions();
  assert.equal(report.mirrored, true);
  assert.equal(server.journals.get("cold").record.mirrorOf, 9);
  assert.deepEqual(report.stray, ["paper"]);
  assert.deepEqual(seen, [["paper"]]);
  server.journals.delete("cold");
  const missing = await ana.ops.reconcileMissions();
  assert.equal(missing.missingJournal, "cold");
  assert.equal(server.settings.mission.name, "Cold Lantern", "nothing is lost");
  assert.equal(missing.remade, "cold", "the setting's journal is made again as a new mirror (#613)");
  const { missionId: _id, rev: _rev, pending: _pending, ...held } = server.settings.mission;
  assert.deepEqual(server.journals.get("cold").record, { ...held, mirrorOf: 9 });
});

test("the journal of the mission in play, deleted by anything, is made again by the lead and the GCs are told (#613)", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  const before = structuredClone(server.settings.mission);
  // Another mission's journal is nobody's to remake.
  server.journals.delete("paper");
  assert.equal(await ana.ops.journalDeleted("paper"), false);
  assert.equal(server.journals.has("paper"), false);
  server.journals.delete("cold");
  // Only the lead acts, whoever deleted it.
  assert.equal(await ben.ops.journalDeleted("cold"), false);
  assert.equal(server.journals.has("cold"), false);
  assert.equal(await ana.ops.journalDeleted("cold"), true);
  assert.deepEqual(server.settings.mission, before, "the mission did not end, move or change");
  assert.equal(server.journals.get("cold").name, "Cold Lantern");
  assert.equal(server.journals.get("cold").record.mirrorOf, before.rev);
  assert.equal(server.journals.get("cold").record.state, "active");
  assert.deepEqual(
    server.notices
      .filter(notice => notice.kind === "remadeJournal")
      .map(({ journalId, name, state }) => [journalId, name, state]),
    [["cold", "Cold Lantern", "active"]]
  );
  // The mission goes on working against its journal.
  assert.equal((await ana.ops.missionOp("setCaliber", { caliber: 4 })).status, "done");
  await ana.ops.mirror();
  assert.equal(server.journals.get("cold").record.caliber, 4);
  // Something that deletes it again at once is not chased; the next reconciliation makes it again.
  server.journals.delete("cold");
  assert.equal(await ana.ops.journalDeleted("cold"), false);
  assert.equal((await ana.ops.reconcileMissions()).remade, "cold");
  assert.equal(server.journals.has("cold"), true);
});

test("a journal of that id that is not a mission's, or an unfinished change, leaves the deleted journal to be reported (#613)", async () => {
  const { server, ana } = table();
  server.journals.delete("cold");
  server.plain = new Map([["cold", { id: "cold", name: "Somebody's notes" }]]);
  assert.equal(await ana.ops.journalDeleted("cold"), false);
  const report = await ana.ops.reconcileMissions();
  assert.deepEqual([report.missingJournal, report.remade], ["cold", null]);
  assert.equal(server.settings.mission.missionId, "cold", "nothing is lost");

  const busy = table();
  busy.server.journals.delete("cold");
  busy.server.settings.mission.pending = { call: "c1", run: "advance", by: "ana" };
  assert.equal(await busy.ana.ops.journalDeleted("cold"), false, "a change is under way");
  assert.equal(busy.server.journals.has("cold"), false);
});

test("a setting with content and no journal gets one: in play keeps the setting, a plan empties it", async () => {
  const active = table({ inPlay: false });
  active.server.settings.mission = { name: "Glass Wake", active: true, objectives: ["Board the ferry"] };
  const report = await active.ana.ops.reconcileMissions();
  const id = report.adopted;
  assert.equal(active.server.journals.get(id).name, "Glass Wake");
  assert.equal(active.server.settings.mission.missionId, id);
  assert.equal(active.server.journals.get(id).record.mirrorOf, 0);
  assert.equal((await active.ana.ops.reconcileMissions()).adopted, null, "once only");

  const plan = table({ inPlay: false });
  plan.server.settings.mission = { name: "Salt Line", objectives: ["Find the buyer"], recordId: "r1" };
  const planned = await plan.ana.ops.reconcileMissions();
  assert.equal(plan.server.journals.get(planned.adopted).record.state, "planned");
  assert.equal(plan.server.settings.mission.missionId, null);
  assert.deepEqual(plan.server.settings.mission.objectives, []);

  const empty = table({ inPlay: false });
  empty.server.settings.mission = { name: "", objectives: [], recordId: "r2" };
  assert.equal((await empty.ana.ops.reconcileMissions()).adopted, null);

  // A key no journal can hold: the repair says so and goes on, instead of failing at every connection.
  const odd = table({ inPlay: false });
  odd.server.settings.mission = { name: "Glass Wake", active: true, "a.b": 1 };
  const passed = await odd.ana.ops.reconcileMissions();
  assert.deepEqual([passed.status, passed.adopted], ["done", null]);
  assert.equal(odd.server.settings.mission.name, "Glass Wake");
});

test("Start mirrors the outgoing mission before its record leaves the setting", async () => {
  const { server, ana } = table();
  await ana.ops.missionOp("addObjective", { title: "Added a moment before the start" });
  assert.deepEqual(server.journals.get("cold").record.objectives, [], "the two-second mirror has not run");
  const started = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  assert.equal(started.ok, true);
  await server.advance(MIRROR_DELAY_MS * 2);
  const cold = server.journals.get("cold").record;
  assert.deepEqual([cold.objectives, cold.mirrorOf], [["Added a moment before the start"], 4]);
  assert.equal(server.settings.mission.missionId, "paper");
});

test("an operation with several writes survives a failure at any of them", async () => {
  const whole = table();
  assert.equal((await whole.ana.ops.missionOp("reorder", { other: "paper" })).ok, true);
  assert.equal(whole.server.settings.mission.order, 2);
  assert.deepEqual(
    [whole.server.journals.get("paper").name, whole.server.journals.get("paper").record.order],
    ["Paper Moon (first)", 1]
  );
  assert.equal(whole.server.settings.campaign.reordered, true);
  const total = whole.server.writes.length;
  for (let at = 2; at <= total; at += 1) {
    const { server, ana } = table();
    server.failAt = at;
    await ana.ops.missionOp("reorder", { other: "paper" }).catch(() => {});
    await settle();
    await ana.ops.reconcileMissions();
    assert.deepEqual(outcome(server), outcome(whole.server), `after a failure at write ${at}`);
  }
});

test("giving a journal to an older setting is safe to retry: one journal, whichever write fails", async () => {
  for (const mission of [
    { name: "Glass Wake", active: true, objectives: ["Board the ferry"] },
    { name: "Salt Line", objectives: ["Find the buyer"] }
  ]) {
    for (let at = 1; at <= 5; at += 1) {
      const { server, ana } = table({ inPlay: false });
      server.settings.mission = structuredClone(mission);
      server.failAt = at;
      await ana.ops.reconcileMissions().catch(() => {});
      server.failAt = 0;
      const report = await ana.ops.reconcileMissions();
      assert.equal(report.status, "done");
      const made = [...server.journals.values()].filter(journal => journal.name === mission.name);
      assert.equal(made.length, 1, `${mission.name}, failure at write ${at}`);
      assert.deepEqual(report.stray, []);
      assert.equal(server.settings.mission.pending, null);
      assert.equal(server.settings.mission.missionId, mission.active ? made[0].id : null);
      assert.deepEqual(server.settings.mission.objectives, mission.active ? mission.objectives : []);
      assert.deepEqual(made[0].record.objectives, mission.objectives);
    }
  }
});

test("a key removed from a setting stays removed when the patch waits in pending", async () => {
  const { server, ana } = table();
  server.settings.campaign = { obsolete: true, seasonId: "s1" };
  server.settings.seasons = { s1: { name: "Old" } };
  assert.equal((await ana.ops.missionOp("dropQuality", { id: "s1" })).ok, true);
  assert.deepEqual(server.settings.campaign, { seasonId: "s1" });
  assert.deepEqual(server.settings.seasons, { s9: { name: "New" } });
});

test("a result message that is lost is fetched by asking, and the operation is not run again", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  server.lostQueries = name => name === OP_RESULT_QUERY;
  const sent = ben.ops.missionOp("addObjective", { title: "Once" });
  await settle();
  assert.deepEqual(server.settings.mission.objectives, ["Once"]);
  await server.advance(RESULT_POLL_MS + 10);
  const result = await sent;
  assert.deepEqual([result.ok, result.status], [true, "done"]);
  assert.deepEqual(server.settings.mission.objectives, ["Once"]);
  // A lead that reloaded knows nothing of the operation: the sender is told, and nothing is sent twice.
  const forgotten = ben.ops.missionOp("addObjective", { title: "Twice?" });
  await settle();
  const relaunched = server.client("ana", { registries: undefined });
  void relaunched;
  void ana;
  await server.advance(RESULT_POLL_MS + 10);
  assert.equal((await forgotten).status, "lost");
});

/** A Start on Ana's console that stops inside one step until `release()` is called. */
function pausedStart(users, pauseAt) {
  const seats = table({ users });
  let release;
  const gate = new Promise(resolve => (release = resolve));
  const post = seats.ana.world.post;
  seats.ana.world.post = async (key, value) => {
    if (key === pauseAt) await gate;
    return post(key, value);
  };
  const start = seats.ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  return { ...seats, start, release };
}

test("a step that runs longer than the lease keeps its lease, so a new lead does not repeat it", async () => {
  const { server, ben, start, release } = pausedStart(["ana", "ben"], "roll:rook");
  await settle();
  server.users = new Map([
    ["ben", server.users.get("ben")],
    ["ana", server.users.get("ana")]
  ]);
  await server.advance(LEASE_MS + 200);
  assert.equal((await ben.ops.reconcileMissions()).status, "busy", "Ana's console renewed the lease while it worked");
  release();
  assert.equal((await start).ok, true);
  await server.advance(LEASE_MS + 200);
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual([server.period, server.rolls], [8, 1]);
  assert.equal(server.timers.length, 0, "the renewal stops with the operation");
});

test("an execution that lost its operation to another lead stops writing when it wakes", async () => {
  const { server, ben, start, release } = pausedStart(["ana", "ben"], "roll:rook");
  await settle();
  server.users = new Map([
    ["ben", server.users.get("ben")],
    ["ana", server.users.get("ana")]
  ]);
  // Ana's browser tab is frozen: nothing of hers runs, the lease goes stale, and Ben's console finishes the Start.
  server.timers.length = 0;
  server.time += LEASE_MS + 200;
  const report = await ben.ops.reconcileMissions();
  assert.deepEqual([report.status, report.repaired], ["done", "start"]);
  const finished = structuredClone(outcome(server));
  const writes = server.writes.length;
  // The tab wakes: its message goes out (keyed by agent, so it is the same message), then it finds the operation gone.
  release();
  const result = await start;
  assert.deepEqual([result.ok, result.status], [false, "takenOver"]);
  assert.deepEqual(outcome(server), finished);
  assert.equal(server.writes.length, writes + 1, "one repeated message and no other write");
  assert.deepEqual([server.period, server.rolls], [8, 1]);
});

test("an operation another lead finished is not sent again by its sender", async () => {
  const { server, ana, ben, cy } = table({ users: ["ana", "ben", "cy"] });
  let release;
  const gate = new Promise(resolve => (release = resolve));
  const update = ana.world.updateJournals;
  ana.world.updateJournals = async updates => {
    await gate;
    return update(updates);
  };
  // Cy sends a two-write operation; Ana's console begins it and freezes at its journal write.
  const sent = cy.ops.missionOp("reorder", { other: "paper" });
  await settle();
  assert.equal(server.settings.mission.pending.op, "reorder");
  server.users = new Map([
    ["ben", server.users.get("ben")],
    ["ana", server.users.get("ana")],
    ["cy", server.users.get("cy")]
  ]);
  server.timers.length = 0;
  server.time += LEASE_MS + 200;
  assert.equal((await ben.ops.reconcileMissions()).repaired, "reorder");
  const revAfterRepair = server.settings.mission.rev;
  release();
  await settle();
  const result = await sent;
  assert.equal(result.status, "takenOver");
  assert.equal(server.settings.mission.rev, revAfterRepair, "the operation was not run a second time");
  assert.equal(server.settings.mission.pending, null);
});

test("with no mission in play an operation that names no journal has no target", async () => {
  const { server, ana } = table({ inPlay: false });
  const before = structuredClone(server.settings.mission);
  assert.deepEqual(await ana.ops.missionOp("addObjective", { title: "x" }), {
    ok: false,
    status: "refused",
    message: "No such mission."
  });
  const renamed = await ana.ops.missionOp("rename", { name: "Nothing" });
  assert.deepEqual([renamed.ok, renamed.status], [false, "refused"]);
  assert.deepEqual(server.settings.mission, before);
  assert.equal((await ana.ops.reconcileMissions()).adopted, null, "no journal is made for it");
  // A write that touches no mission still works.
  assert.equal((await ana.ops.missionOp("setSeason", { id: "s2", name: "Winter" })).ok, true);
  assert.deepEqual(server.settings.seasons, { s2: { name: "Winter" } });
});

test("a console that wakes after another lead finished does not write its old remaining values", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  let release;
  const gate = new Promise(resolve => (release = resolve));
  const update = ana.world.updateJournals;
  ana.world.updateJournals = async updates => {
    await gate;
    return update(updates);
  };
  const frozen = ana.ops.missionOp("reorder", { other: "paper" });
  await settle();
  server.users = new Map([
    ["ben", server.users.get("ben")],
    ["ana", server.users.get("ana")]
  ]);
  server.timers.length = 0;
  server.time += LEASE_MS + 200;
  assert.equal((await ben.ops.reconcileMissions()).repaired, "reorder");
  // Later work changes what the frozen console still means to write.
  server.settings.campaign = { reordered: false, seasonId: "s4" };
  release();
  assert.equal((await frozen).status, "takenOver");
  assert.deepEqual(server.settings.campaign, { reordered: false, seasonId: "s4" });
});

test("a sender stops waiting when the lead answers nothing, has left, or no longer runs operations", async () => {
  const silent = table({ users: ["ana", "ben"] });
  silent.ana.ops.handleQuery = () => ({ status: "queued" });
  const sent = silent.ben.ops.missionOp("addObjective", { title: "x" });
  await settle();
  silent.server.lostQueries = (name, payload) => name === OP_QUERY && payload.poll === true;
  await silent.server.advance((RESULT_POLL_MS + 10) * RESULT_POLL_TRIES);
  assert.equal((await sent).status, "lost");
  assert.equal(silent.server.timers.length, 0);

  const gone = table({ users: ["ana", "ben"] });
  gone.ana.ops.handleQuery = () => ({ status: "queued" });
  const left = gone.ben.ops.missionOp("addObjective", { title: "x" });
  await settle();
  gone.server.users.get("ana").active = false;
  await gone.server.advance(RESULT_POLL_MS + 10);
  assert.equal((await left).status, "leadLeft");
});

test("a player coming or going runs no repair; after Skip this agent the next agent gets its retry", async () => {
  const { server, ana } = table();
  server.broken = "rook";
  await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
  const notices = server.notices.length;
  assert.deepEqual(await ana.ops.usersChanged({ gc: false }), { status: "notLead" });
  assert.equal(server.notices.length, notices, "no second failure notice");
  assert.equal(server.settings.mission.pending.failed.tries, 2);
  // Skipping rook, tinker's write fails once: it is retried rather than reported.
  const write = ana.world.writeField;
  let failures = 1;
  ana.world.writeField = async field => {
    if (field.uuid === "Actor.tinker" && failures-- > 0) throw new Error("tinker: busy for a moment");
    return write(field);
  };
  const report = await ana.ops.reconcileMissions(choice(server, "step"));
  assert.equal(report.status, "done");
  assert.deepEqual(server.flags, { "Actor.tinker:liquidation": 12 });
});

test("a plan given its own journal carries no mirror mark, and an in-play one is stored as checked", async () => {
  const plan = table({ inPlay: false });
  plan.server.settings.mission = { name: "Salt Line", objectives: ["Find the buyer"] };
  const planned = await plan.ana.ops.reconcileMissions();
  assert.equal("mirrorOf" in plan.server.journals.get(planned.adopted).record, false);

  const active = table({ inPlay: false });
  active.server.settings.mission = { name: "Glass Wake", active: true, objectives: "not a list" };
  const report = await active.ana.ops.reconcileMissions();
  assert.equal(active.server.settings.mission.damaged, true);
  assert.equal(active.server.journals.get(report.adopted).record.damaged, true);
});

test("a lead that lost the lead while it waited on another console's step starts nothing new", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben", "cy"] });
  server.settings.mission.pending = { op: "end", journalId: "cold", by: "cy", at: server.time, step: 0, then: [] };
  const waiting = ana.ops.missionOp("addObjective", { title: "Tail the courier" });
  await settle();
  // Ben becomes the lead and Cy leaves: Ben repairs Cy's step and goes on working.
  Object.defineProperty(server, "leadId", { get: () => "ben" });
  server.users.get("cy").active = false;
  await ben.ops.usersChanged({ gc: true });
  assert.equal(server.settings.mission.pending, null);
  assert.equal((await ben.ops.missionOp("addObjective", { title: "Photograph the ledger" })).status, "done");
  await server.advance(600);
  const result = await waiting;
  assert.equal(result.status, "moved");
  assert.equal(result.leadId, "ben");
  assert.deepEqual(server.settings.mission.objectives, ["Photograph the ledger"]);
});

test("Skip the rest keeps the remaining writes when one of them fails, and the next try finishes", async () => {
  const { server, ana } = table();
  server.settings.sceneState = { storySceneId: "s1" };
  server.settings.mission.pending = {
    op: "end",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [{ setting: "sceneState", patch: { storySceneId: null } }]
  };
  // The write fails on the first try and on its one retry.
  const write = server.write;
  let failures = 2;
  server.write = (kind, detail) => {
    if (kind === "setting" && detail?.key === "sceneState" && failures > 0 && (failures -= 1) >= 0)
      throw new RangeError("write failed: sceneState");
    return write(kind, detail);
  };
  const report = await ana.ops.reconcileMissions(choice(server, "rest"));
  assert.equal(report.status, "failed");
  assert.equal(server.settings.mission.pending.then.length, 1, "the unfinished write is kept");
  assert.equal(server.settings.sceneState.storySceneId, "s1");
  assert.equal((await ana.ops.reconcileMissions(choice(server, "rest"))).status, "done");
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.settings.sceneState.storySceneId, null);
});

for (const call of ["writeRecord", "abandon", "mirror"])
  test(`a console that wakes after another lead finished and cleared the step cannot use ${call}`, async () => {
    const { server, ana, ben } = table({ users: ["ana", "ben"] });
    let release;
    server.gate = new Promise(resolve => (release = resolve));
    server.caliber = 5;
    const slow = ana.ops.missionOp("slow", { call });
    await settle();
    const begun = server.settings.mission.pending;
    assert.deepEqual([begun.by, begun.run === "forged"], ["ana", false], "an operation cannot name its own run");
    // Ana's tab freezes; Ben becomes the lead, finds the lease stale, finishes the step and works on.
    server.users = new Map([
      ["ben", server.users.get("ben")],
      ["ana", server.users.get("ana")]
    ]);
    server.timers.length = 0;
    server.time += LEASE_MS + 200;
    server.gate = null;
    await ben.ops.reconcileMissions();
    assert.equal(server.settings.mission.pending, null);
    await ben.ops.missionOp("addObjective", { title: "Tail the courier" });
    const finished = structuredClone(outcome(server));
    const writes = server.writes.length;
    const abandoned = server.notices.filter(notice => notice.kind === "abandoned").length;
    server.caliber = 9;
    release();
    const result = await slow;
    assert.deepEqual([result.ok, result.status], [false, "takenOver"]);
    assert.deepEqual(outcome(server), finished);
    assert.equal(server.writes.length, writes);
    assert.equal(server.notices.filter(notice => notice.kind === "abandoned").length, abandoned);
  });

test("a console that lost the lead while it waited does not take the repair from the new lead", async () => {
  const { server, ana } = table({ users: ["ana", "ben", "cy"] });
  server.settings.mission.pending = { op: "end", journalId: "cold", by: "cy", at: server.time, step: 0, then: [] };
  const waiting = ana.ops.missionOp("addObjective", { title: "Tail the courier" });
  await settle();
  Object.defineProperty(server, "leadId", { get: () => "ben" });
  server.users.get("cy").active = false;
  // Ana wakes before Ben has repaired anything.
  await server.advance(600);
  const result = await waiting;
  assert.deepEqual([result.status, result.leadId], ["moved", "ben"]);
  assert.equal(server.settings.mission.pending.by, "cy", "the repair is left to Ben");
});

test("a new lead's choice for a step that failed on another console does not wait for that console's lease", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  server.broken = "rook";
  const failed = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
  assert.equal(failed.status, "failed");
  server.users = new Map([
    ["ben", server.users.get("ben")],
    ["ana", server.users.get("ana")]
  ]);
  const report = await ben.ops.reconcileMissions(choice(server, "step"));
  assert.equal(report.status, "done");
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual(server.flags, { "Actor.tinker:liquidation": 12 });
});

test("a deleted mission that was once played is not reported as stray", async () => {
  const { server, ana } = table();
  Object.assign(server.journals.get("paper"), { deleted: true });
  server.journals.get("paper").record.state = "ended";
  assert.deepEqual((await ana.ops.reconcileMissions()).stray, []);
});

test("a step's patch cannot replace the keys the fencing rests on", async () => {
  const { server, ana } = table();
  const result = await ana.ops.missionOp("slow", { call: "forge" });
  assert.equal(result.status, "done");
  assert.equal(server.settings.mission.pending, null);
});

test("mirroring by hand waits out an unfinished step", async () => {
  const { server, ana } = table({ users: ["ana", "cy"] });
  server.settings.mission.rev = 9;
  server.settings.mission.pending = { op: "end", journalId: "cold", by: "cy", at: server.time, step: 0, then: [] };
  assert.equal(await ana.ops.mirror(), false);
  assert.equal(server.journals.get("cold").record.mirrorOf, 3);
});

test("a dialog operation without its digest is an error on every console, before anything is sent", async () => {
  const { server, ben } = table({ users: ["ana", "ben"] });
  const writes = server.writes.length;
  await assert.rejects(ben.ops.missionOp("end", { endDate: "day-9" }), /needs the digest/);
  assert.equal(server.writes.length, writes);
});

test("a Skip whose own write fails is tried again before the step runs", async () => {
  const { server, ana } = table();
  server.broken = "rook";
  await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
  // Write 1 takes the step up again; write 2 is the Skip's own, and it fails once.
  server.failAt = 2;
  const report = await ana.ops.reconcileMissions(choice(server, "step"));
  assert.equal(report.status, "done");
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual(server.flags, { "Actor.tinker:liquidation": 12 });
});

test("a moved answer that arrives before the acknowledgement still sends the operation on, once", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  const query = ben.world.query;
  ben.world.query = async (to, name, payload, options) => {
    if (to !== "ana" || payload.poll) return query(to, name, payload, options);
    // Ana stopped leading: her answer reaches Ben, her acknowledgement does not.
    Object.defineProperty(server, "leadId", { get: () => "ben" });
    ben.ops.handleResult({ id: payload.id, result: { ok: false, status: "moved" } }, { user: { id: "ana" } });
    throw new RangeError("timeout");
  };
  const result = await ben.ops.missionOp("addObjective", { title: "Tail the courier" });
  assert.equal(result.status, "done");
  assert.deepEqual(server.settings.mission.objectives, ["Tail the courier"]);
  assert.equal(ana.ops.status(), null);
});

test("Start with the outgoing mission's journal gone gives it a journal again before its record leaves", async () => {
  const { server, ana } = table();
  server.journals.delete("cold");
  const result = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  assert.equal(result.status, "done");
  assert.equal(server.settings.mission.missionId, "paper");
  const kept = server.journals.get("cold");
  assert.deepEqual([kept.name, kept.record.name, kept.record.mirrorOf], ["Cold Lantern", "Cold Lantern", 3]);
});

test("a field write checks whose operation it is last thing, after the document was looked up", async () => {
  const { server, ana } = table();
  // While Ana's console looks the actor up, another lead takes the operation over.
  server.beforeField = () => {
    server.beforeField = null;
    server.settings.mission.pending = { ...server.settings.mission.pending, by: "ben", run: "bens" };
  };
  server.flags["Actor.rook:downtimeFrom"] = "start-day";
  const result = await ana.ops.missionOp("end", { endDate: "day-9" }, { digest: digestOf(["Caliber 2"]) });
  assert.equal(result.status, "takenOver");
  assert.equal(server.flags["Actor.rook:downtimeFrom"], "start-day");
});

test("an unfinished operation with steps this console does not know is kept, not called finished", async () => {
  const { server, ana } = table();
  server.settings.mission.pending = {
    op: "fromANewerBuild",
    journalId: "cold",
    by: "zed",
    at: 1,
    step: 1,
    steps: ["one", "two", "three"],
    then: []
  };
  const begun = structuredClone(server.settings.mission.pending);
  const report = await ana.ops.reconcileMissions();
  assert.equal(report.status, "failed");
  // Left as it was found: no lease taken, so a console that knows these steps can repair it at once.
  assert.deepEqual(server.settings.mission.pending, begun);
  assert.deepEqual(await ana.ops.reconcileMissions({ skip: "rest", failure: { run: null, step: null } }), report);
  assert.deepEqual(server.settings.mission.pending, begun);
  assert.equal(server.notices.filter(notice => notice.kind === "failed").length, 2);
});

test("an acknowledgement lost on the way back does not make the operation look unsent", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  const query = ben.world.query;
  let lose = true;
  ben.world.query = async (to, name, payload, options) => {
    const answer = await query(to, name, payload, options);
    if (name === OP_QUERY && !payload.poll && lose) {
      lose = false;
      throw new RangeError("timeout");
    }
    return answer;
  };
  const result = await ben.ops.missionOp("addObjective", { title: "Tail the courier" });
  assert.equal(result.status, "done");
  assert.deepEqual(server.settings.mission.objectives, ["Tail the courier"]);

  // A request that never arrived: noAnswer for certain, and the lead drops it should it turn up late.
  let sentId = null;
  server.lostQueries = (name, payload) => name === OP_QUERY && !payload.poll && Boolean((sentId = payload.id));
  const unsent = await ben.ops.missionOp("addObjective", { title: "Photograph the ledger" });
  assert.deepEqual([unsent.status, unsent.uncertain], ["noAnswer", false]);
  server.lostQueries = null;
  const late = ana.ops.handleQuery(
    { id: sentId, name: "addObjective", args: { title: "Photograph the ledger" } },
    { user: { id: "ben" } }
  );
  assert.equal(late.status, "unknown");
  await settle();
  assert.deepEqual(server.settings.mission.objectives, ["Tail the courier"]);
});

test("a write that fails outside a step is repaired at once, and the caller hears how that went", async () => {
  const whole = table();
  await whole.ana.ops.missionOp("reorder", { other: "paper" });
  const total = whole.server.writes.length;
  for (let at = 2; at <= total; at += 1) {
    const { server, ana } = table();
    server.failAt = at;
    const result = await ana.ops.missionOp("reorder", { other: "paper" });
    assert.deepEqual([result.ok, result.status], [true, "done"], `after a failure at write ${at}`);
    // A mirror that failed follows on its timer.
    await server.advance(MIRROR_DELAY_MS * 4);
    assert.deepEqual(outcome(server), outcome(whole.server), `after a failure at write ${at}`);
  }
});

test("an operation queued behind a repair that fails is not reported as done", async () => {
  const { server, ana } = table();
  server.settings.sceneState = { storySceneId: "s1" };
  server.settings.mission.pending = {
    op: "end",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 1,
    then: []
  };
  // The older operation's last setting write fails once: the new request has not run, and must not say it has.
  const write = server.write;
  let settingWrites = 0;
  server.write = (kind, detail) => {
    if (kind === "setting" && (settingWrites += 1) === 2) throw new RangeError("write failed: setting");
    return write(kind, detail);
  };
  server.settings.mission.rev = 9;
  await assert.rejects(ana.ops.missionOp("addObjective", { title: "Tail the courier" }), /write failed/);
  assert.deepEqual(server.settings.mission.objectives, []);
  assert.equal(server.settings.mission.pending.op, "end");
  // The next operation repairs the older one first, then runs.
  assert.equal((await ana.ops.missionOp("addObjective", { title: "Tail the courier" })).status, "done");
  assert.deepEqual(server.settings.mission.objectives, ["Tail the courier"]);
});

test("a journal that will not take the mirror does not keep a finished operation open", async () => {
  const { server, ana } = table();
  const write = server.write;
  server.write = (kind, detail) => {
    if (kind === "journals") throw new RangeError("write failed: journals");
    return write(kind, detail);
  };
  server.settings.mission.pending = { op: "end", journalId: "cold", by: "ana", at: server.time, step: 1, then: [] };
  server.settings.mission.rev = 9;
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.equal(server.settings.mission.pending, null);
  assert.equal((await ana.ops.missionOp("addObjective", { title: "Tail the courier" })).status, "done");
  // Once the journal takes writes again the mirror catches up by itself.
  server.write = write;
  await server.advance(MIRROR_DELAY_MS * 70);
  assert.equal(server.journals.get("cold").record.mirrorOf, server.settings.mission.rev);
});

test("an operation begun with other steps than this build's is kept, also when its name is known", async () => {
  const { server, ana } = table();
  server.settings.mission.pending = {
    op: "start",
    journalId: "paper",
    by: "zed",
    at: 1,
    step: 1,
    steps: ["period", "record", "then", "rolls", "agents", "notes", "debrief"],
    then: []
  };
  assert.equal((await ana.ops.reconcileMissions()).status, "failed");
  assert.equal(server.settings.mission.pending.op, "start");
  // One custom step under an unknown name is not taken for the plain kind either.
  server.settings.mission.pending = { op: "fromANewerBuild", by: "zed", at: 1, step: 0, steps: ["special"], then: [] };
  assert.equal((await ana.ops.reconcileMissions()).status, "failed");
  assert.equal(server.settings.mission.pending.op, "fromANewerBuild");
});

test("a step's own field write is fenced like the engine's", async () => {
  const { server, ana } = table();
  server.beforeField = () => {
    server.beforeField = null;
    server.settings.mission.pending = { ...server.settings.mission.pending, by: "ben", run: "bens" };
  };
  const result = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  assert.equal(result.status, "takenOver");
  assert.deepEqual(server.flags, {});
});

test("a lead this console has not heard from before cannot vouch that a request never ran", async () => {
  const { server, ben } = table({ users: ["ana", "ben"] });
  server.lostQueries = (name, payload) => name === OP_QUERY && !payload.poll;
  const unsent = await ben.ops.missionOp("addObjective", { title: "Tail the courier" });
  assert.deepEqual([unsent.status, unsent.uncertain], ["noAnswer", true]);
});

test("the choice to skip one agent is kept with the operation until that agent is set aside", async () => {
  const { server, ana } = table();
  server.broken = "rook";
  await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
  // The console takes the step up again with the choice, then cannot write the Skip itself (and stops there).
  const write = server.write;
  let settingWrites = 0;
  server.write = (kind, detail) => {
    if (kind === "setting" && [2, 4].includes((settingWrites += 1))) throw new RangeError("write failed: setting");
    return write(kind, detail);
  };
  assert.equal((await ana.ops.reconcileMissions(choice(server, "step"))).status, "failed");
  assert.equal(server.settings.mission.pending.skipStep, "agents");
  // A later repair without the choice (this console after a reload, or another lead) still sets rook aside.
  server.write = write;
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.deepEqual(server.flags, { "Actor.tinker:liquidation": 12 });
});

test("the repair goes on past a dotted key in the mission in play, and does not mirror once the lead has moved", async () => {
  const dotty = table();
  dotty.server.settings.mission["a.b"] = 1;
  dotty.server.journals.get("cold").name = "Cold Lantern II";
  dotty.server.journals.get("paper").name = "Paper Trail II";
  assert.equal((await dotty.ana.ops.reconcileMissions()).status, "done");
  assert.equal(dotty.server.journals.get("paper").record.name, "Paper Trail II");

  const { server, ana } = table({ users: ["ana", "ben"] });
  server.settings.mission.rev = 9;
  server.journals.get("paper").name = "Paper Trail II";
  const write = server.write;
  server.write = (kind, detail) => {
    if (kind === "journals") server.users.get("ana").isGM = false;
    return write(kind, detail);
  };
  assert.equal((await ana.ops.reconcileMissions()).status, "notLead");
  assert.equal(server.journals.get("cold").record.mirrorOf, 3);
});

test("a remaining write to a document deleted meanwhile is passed over aloud, and the rest is done", async () => {
  const { server, ana } = table();
  server.gone = new Set(["Actor.rook"]);
  server.settings.mission.pending = {
    op: "end",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [
      { field: { uuid: "Actor.rook", path: "downtimeFrom", value: "day" } },
      { setting: "campaign", patch: { ended: true } }
    ]
  };
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.equal(server.settings.campaign.ended, true);
  assert.deepEqual(
    server.notices.filter(notice => notice.kind === "missingDocument").map(notice => notice.uuid),
    ["Actor.rook"]
  );
});

test("the repair's name writes leave a record with a dotted key alone, and stop when the lead moves", async () => {
  const { server, ana } = table({ users: ["ana", "ben"] });
  const planned = (id, name, extra = {}) =>
    server.journals.set(id, { id, name: `${name} II`, folderId: null, record: { name, state: "planned", ...extra } });
  planned("ash", "Ash Road", { "a.b": 1 });
  planned("brass", "Brass Key");
  planned("zinc", "Zinc Line");
  const write = server.write;
  server.write = (kind, detail) => {
    if (kind === "journals" && detail.ids[0] === "brass") server.users.get("ana").isGM = false;
    return write(kind, detail);
  };
  assert.equal((await ana.ops.reconcileMissions()).status, "notLead");
  const names = ["ash", "brass", "zinc"].map(id => server.journals.get(id).record.name);
  assert.deepEqual(names, ["Ash Road", "Brass Key II", "Zinc Line"]);
  assert.equal(server.journals.get("ash").record["a.b"], 1);
});

test("a remaining write to a journal deleted meanwhile is passed over aloud, and the rest is done", async () => {
  const { server, ana } = table();
  server.settings.mission.pending = {
    op: "reorder",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [{ journal: { id: "gone", record: { order: 1 } } }, { setting: "campaign", patch: { reordered: true } }]
  };
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.settings.campaign.reordered, true);
  assert.deepEqual(
    server.notices.filter(notice => notice.kind === "missingJournal").map(notice => notice.journalId),
    ["gone"]
  );
});

test("a record that could not reach its deleted journal stays in the setting: nothing blocked, nothing lost", async () => {
  const { server, ana } = table();
  const record = { name: "Cold Lantern", state: "filed", objectives: [], caliber: 2 };
  server.journals.delete("cold");
  server.settings.mission.pending = {
    op: "file",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [{ journal: { id: "cold", record } }, { emptySetting: true }]
  };
  const report = await ana.ops.reconcileMissions();
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual([server.settings.mission.name, server.settings.mission.missionId], ["Cold Lantern", "cold"]);
  assert.equal(report.missingJournal, "cold");
  assert.equal(server.notices.filter(notice => notice.kind === "missingJournal").length, 1);
  assert.equal((await ana.ops.missionOp("setCaliber", { caliber: 4 })).status, "done");
});

test("skipping a failed step that has no part to set aside runs it again: the steps after it are not run without it", async () => {
  const { server, ana } = table();
  server.journals.get("paper").record["a.b"] = 1;
  const stopped = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  assert.deepEqual([stopped.status, stopped.step], ["failed", "record"]);
  const again = await ana.ops.reconcileMissions(choice(server, "step"));
  assert.deepEqual([again.status, again.step], ["failed", "record"]);
  assert.equal(server.settings.mission.missionId, "cold");
  assert.deepEqual(server.flags, {});
});

test("a journal deleted after it took the record, before the setting is emptied, leaves the record in the setting", async () => {
  const { server, ana } = table();
  const record = { name: "Cold Lantern", state: "filed", objectives: [], caliber: 2 };
  server.settings.mission.pending = {
    op: "file",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [
      { journal: { id: "cold", record } },
      { journal: { id: "paper", record: { order: 2 } } },
      { emptySetting: true }
    ]
  };
  const write = server.write;
  server.write = (kind, detail) => {
    if (kind === "journals" && detail.ids[0] === "paper") server.journals.delete("cold");
    return write(kind, detail);
  };
  await ana.ops.reconcileMissions();
  assert.equal(server.settings.mission.pending, null);
  assert.deepEqual([server.settings.mission.name, server.settings.mission.missionId], ["Cold Lantern", "cold"]);
  assert.equal(server.notices.filter(notice => notice.kind === "missingJournal").length, 1);
});

test("a journal changed after it took the record is written again before the setting is emptied", async () => {
  const { server, ana } = table();
  const record = { name: "Cold Lantern", state: "filed", objectives: [], caliber: 2 };
  server.settings.mission.pending = {
    op: "file",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [{ journal: { id: "cold", record } }, { emptySetting: true }]
  };
  // A hook that cuts the record down, once.
  const write = server.write;
  let cut = true;
  server.write = (kind, detail) => {
    write(kind, detail);
    if (kind === "journals" && cut) queueMicrotask(() => (server.journals.get("cold").record = { name: "Cold" }));
    if (kind === "journals") cut = false;
  };
  await ana.ops.reconcileMissions();
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.settings.mission.missionId, null);
  assert.deepEqual(server.journals.get("cold").record, record);
});

test("the journal is looked at again inside the write that empties the setting", async () => {
  const { server, ana } = table();
  const record = { name: "Cold Lantern", state: "filed", objectives: [], caliber: 2 };
  server.settings.mission.pending = {
    op: "file",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [{ journal: { id: "cold", record } }, { emptySetting: true }]
  };
  // Deleted while the write waits its turn behind a lease renewal: after the first look, before the write.
  const fresh = ana.world.defaultRecord;
  ana.world.defaultRecord = () => {
    server.journals.delete("cold");
    return fresh();
  };
  await ana.ops.reconcileMissions();
  assert.deepEqual([server.settings.mission.name, server.settings.mission.missionId], ["Cold Lantern", "cold"]);
});

test("a console that loses the lead during a repair leaves the rest of it to the new lead", async () => {
  const { server, ana } = table({ users: ["ana", "ben"] });
  server.journals.get("paper").name = "Paper Trail II";
  server.settings.mission.pending = { op: "end", journalId: "cold", by: "ana", at: server.time, step: 1, then: [] };
  const write = server.write;
  let settingWrites = 0;
  server.write = (kind, detail) => {
    if (kind === "setting" && (settingWrites += 1) === 2) server.users.get("ana").isGM = false;
    return write(kind, detail);
  };
  assert.equal((await ana.ops.reconcileMissions()).status, "notLead");
  assert.notEqual(server.journals.get("paper").record.name, "Paper Trail II");
  // The new lead's repair takes the planned mission's new name into its record.
  server.write = write;
  server.users.get("ana").isGM = true;
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.equal(server.journals.get("paper").record.name, "Paper Trail II");
});

test("a rename made in Foundry while a step was unfinished reaches the record at the next repair", async () => {
  const { server, ana } = table({ users: ["ana", "ben"] });
  server.settings.mission.pending = {
    op: "end",
    journalId: "cold",
    by: "ben",
    run: "bens",
    at: server.time,
    step: 0,
    then: []
  };
  assert.equal((await ana.ops.reconcileMissions()).status, "busy");
  // Ben's console finishes; the lead, which was waiting the lease out, completes the repair without another event.
  server.journals.get("cold").name = "Cold Lantern II";
  server.settings.mission.pending = null;
  ana.ops.settingChanged();
  await server.advance(0);
  assert.equal(server.settings.mission.name, "Cold Lantern II");
});

test("a request that waited on an earlier operation another console then took over is sent again, not dropped", async () => {
  const { server, ana } = table({ users: ["ana", "ben"] });
  server.settings.mission.pending = {
    op: "reorder",
    journalId: "cold",
    by: "ana",
    at: server.time,
    step: 0,
    then: [{ setting: "campaign", patch: { reordered: true } }]
  };
  const write = server.write;
  server.write = (kind, detail) => {
    if (kind === "setting" && detail.key === "campaign")
      server.settings.mission.pending = { ...server.settings.mission.pending, by: "ben", run: "bens" };
    return write(kind, detail);
  };
  const result = await ana.ops.missionOp("addObjective", { title: "Tail the courier" });
  assert.equal(result.status, "moved");
  assert.deepEqual(server.settings.mission.objectives, []);
});

test("a change that is written is done, also when the mirror asked for at once fails; the mirror follows", async () => {
  const { server, ana } = table();
  const write = server.write;
  let failures = 1;
  server.write = (kind, detail) => {
    if (kind === "journals" && failures > 0 && (failures -= 1) >= 0) throw new RangeError("write failed: journals");
    return write(kind, detail);
  };
  const result = await ana.ops.missionOp("noteNow", { note: "seen at the pier" });
  assert.deepEqual([result.ok, result.status, result.rev], [true, "done", 4]);
  assert.equal(server.settings.mission.note, "seen at the pier");
  assert.equal(server.journals.get("cold").record.mirrorOf, 3);
  await server.advance(MIRROR_DELAY_MS);
  assert.equal(server.journals.get("cold").record.mirrorOf, 4);
});

test("a step another console began and left is looked at again when its lease runs out, unprompted", async () => {
  const { server, ana } = table({ users: ["ana", "ben"] });
  // Ben chose Apply here for an operation with several writes, and his console froze while still connected.
  server.settings.mission.pending = {
    op: "reorder",
    journalId: "cold",
    by: "ben",
    run: "bens",
    at: server.time,
    step: 0,
    then: [{ setting: "campaign", patch: { reordered: true } }]
  };
  ana.ops.settingChanged();
  ana.ops.settingChanged();
  assert.equal(server.timers.length, 1);
  await server.advance(LEASE_MS + 200);
  assert.equal(server.settings.mission.pending, null);
  assert.equal(server.settings.campaign.reordered, true);
});

test("a step another console stopped on, to wait for the GC's choice, is not tried again by the lead's timer", async () => {
  const { server, ana } = table({ users: ["ana", "ben"] });
  const pending = {
    op: "reorder",
    journalId: "cold",
    by: "ben",
    run: "bens",
    at: server.time,
    step: 0,
    then: [{ setting: "campaign", patch: { reordered: true } }]
  };
  server.settings.mission.pending = pending;
  ana.ops.settingChanged();
  server.settings.mission.pending = { ...pending, failed: { step: "then", message: "no", tries: 2 } };
  ana.ops.settingChanged();
  await server.advance(LEASE_MS + 200);
  assert.equal(server.settings.mission.pending.run, "bens");
  assert.equal(server.settings.campaign.reordered, undefined);
});

test("a step's batch of journal writes stops at the journal after a takeover", async () => {
  const { server, ana } = table();
  server.betweenJournals = () => {
    server.betweenJournals = null;
    server.settings.mission.pending = { ...server.settings.mission.pending, by: "ben", run: "bens" };
  };
  const result = await ana.ops.missionOp("slow", { call: "twoJournals" });
  assert.equal(result.status, "takenOver");
  assert.deepEqual([server.journals.get("cold").folderId, server.journals.get("paper").folderId], ["shelf", null]);
});

test("a delayed mirror that fails is tried again by itself, a little later each time", async () => {
  const { server, ana } = table();
  const write = server.write;
  let failures = 2;
  server.write = (kind, detail) => {
    if (kind === "journals" && failures > 0 && (failures -= 1) >= 0) throw new RangeError("write failed: journals");
    return write(kind, detail);
  };
  await ana.ops.missionOp("addObjective", { title: "Tail the courier" });
  await server.advance(MIRROR_DELAY_MS);
  assert.equal(server.journals.get("cold").record.mirrorOf, 3);
  assert.equal(server.timers.length, 1, "the next try is set");
  await server.advance(MIRROR_DELAY_MS * 2);
  assert.equal(server.journals.get("cold").record.mirrorOf, 3);
  await server.advance(MIRROR_DELAY_MS * 4);
  assert.equal(server.journals.get("cold").record.mirrorOf, 4);
  assert.equal(server.timers.length, 0);
});

test("Start over a mission a macro wrote into the setting gives that mission a journal first", async () => {
  const { server, ana } = table({ inPlay: false });
  // Written after the last reconciliation: content, and no journal of its own.
  server.settings.mission = { name: "Night Ferry", state: "planned", objectives: ["Reach the lighthouse"], rev: 2 };
  const result = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  assert.equal(result.status, "done");
  assert.equal(server.settings.mission.missionId, "paper");
  const kept = [...server.journals.values()].filter(journal => journal.name === "Night Ferry");
  assert.equal(kept.length, 1);
  assert.deepEqual(kept[0].record.objectives, ["Reach the lighthouse"]);
});

test("Skip this step never drops the remaining writes of a plain operation: they are tried again", async () => {
  const { server, ana } = table();
  const write = server.write;
  let broken = true;
  server.write = (kind, detail) => {
    if (kind === "journals" && broken) throw new RangeError("write failed: journals");
    return write(kind, detail);
  };
  const failed = await ana.ops.missionOp("reorder", { other: "paper" });
  assert.equal(failed.status, "failed");
  assert.equal((await ana.ops.reconcileMissions(choice(server, "step"))).status, "failed");
  assert.equal(server.settings.mission.pending.op, "reorder", "still unfinished");
  broken = false;
  assert.equal((await ana.ops.reconcileMissions(choice(server, "step"))).status, "done");
  assert.equal(server.journals.get("paper").name, "Paper Moon (first)");
  assert.equal(server.settings.campaign.reordered, true);
});

test("a journal is not created by a console that lost the operation while it looked for the folder", async () => {
  const { server, ana } = table({ inPlay: false });
  server.settings.mission = { name: "Night Ferry", state: "planned", objectives: ["Reach the lighthouse"], rev: 2 };
  server.beforeCreate = () => {
    server.beforeCreate = null;
    server.settings.mission.pending = { ...server.settings.mission.pending, by: "ben", run: "bens" };
  };
  const report = await ana.ops.reconcileMissions();
  assert.equal(report.status, "takenOver");
  assert.equal(server.journals.size, 1);
});

test("Skip the rest stays chosen: a later plain repair leaves the same steps out", async () => {
  const { server, ana } = table();
  server.broken = "rook";
  await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  // The GC chooses Skip the rest, and the note that is still posted fails twice.
  const post = ana.world.post;
  let failures = 2;
  ana.world.post = async (key, value) => {
    if (failures > 0 && (failures -= 1) >= 0) throw new RangeError("cannot post");
    return post(key, value);
  };
  assert.equal((await ana.ops.reconcileMissions(choice(server, "rest"))).status, "failed");
  assert.equal(server.settings.mission.pending.skipRest, true);
  // An ordinary repair afterwards (a reload, another lead) does not run the agents step the GC left out.
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.deepEqual(server.flags, {});
  assert.equal(server.messages["gc-note"], "started");
  assert.equal(server.settings.mission.pending, null);
});

test("a record with a dotted key is not mirrored, and the console says so once", async () => {
  const { server, ana } = table();
  server.settings.mission = { ...server.settings.mission, rev: 9, names: { "Actor.a1": "Rook" } };
  const report = await ana.ops.reconcileMissions();
  assert.equal(report.mirrored, false);
  assert.equal(server.journals.get("cold").record.mirrorOf, 3);
  await ana.ops.reconcileMissions();
  assert.equal(server.notices.filter(notice => notice.kind === "error").length, 1);
});

test("the same request delivered twice is run once", async () => {
  const { server, ana } = table({ users: ["ana", "ben"] });
  const request = { id: "q7", name: "addObjective", args: { title: "Tail the courier" } };
  assert.equal(ana.ops.handleQuery(request, { user: { id: "ben" } }).status, "queued");
  assert.equal(ana.ops.handleQuery(request, { user: { id: "ben" } }).status, "queued");
  await settle();
  const again = ana.ops.handleQuery(request, { user: { id: "ben" } });
  assert.deepEqual([again.status, again.result.status], ["result", "done"]);
  await settle();
  assert.deepEqual(server.settings.mission.objectives, ["Tail the courier"]);
});

test("Start does not replace a mission in play that its journal cannot hold", async () => {
  const { server, ana } = table();
  // A macro left a dotted key in the record: it is not mirrored, so the setting is the only whole copy.
  server.settings.mission = { ...server.settings.mission, rev: 9, names: { "Actor.a1": "Rook" } };
  const result = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook"] });
  assert.equal(result.status, "failed");
  assert.deepEqual(
    [server.settings.mission.missionId, server.settings.mission.names],
    ["cold", { "Actor.a1": "Rook" }]
  );
  assert.equal(server.settings.mission.pending.op, "start");
});

test("a listener of the reconciliation can run an operation of its own", async () => {
  const { server, ana } = table();
  server.settings.mission.rev = 9;
  ana.ops.onReconcile(async () => {
    await ana.ops.missionOp("addObjective", { title: "Added by a listener" });
    await ana.ops.mirror();
  });
  const report = await ana.ops.reconcileMissions();
  assert.equal(report.status, "done");
  assert.deepEqual(server.settings.mission.objectives, ["Added by a listener"]);
});

test("a choice answers one failure: after another try or another operation it is refused", async () => {
  const { server, ana } = table();
  server.broken = "rook";
  await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
  const shown = choice(server, "step");
  // Before the GC answers, an ordinary repair tries again and fails again: a new run.
  assert.equal((await ana.ops.reconcileMissions()).status, "failed");
  const stale = await ana.ops.reconcileMissions(shown);
  assert.equal(stale.status, "changed");
  assert.equal(server.settings.mission.pending.failed.step, "agents", "nothing was skipped");
  assert.equal((await ana.ops.reconcileMissions({ ...shown, failure: stale })).status, "done");
  assert.throws(() => ana.ops.reconcileMissions({ skip: "rest" }), /must name the failure/);
});

test("a lead that has dropped old results cannot vouch that a request never ran", async () => {
  const { server, ana, ben } = table({ users: ["ana", "ben"] });
  for (let i = 0; i < 52; i += 1) await ben.ops.missionOp("setCaliber", { caliber: (i % 5) + 1 });
  server.lostQueries = (name, payload) => name === OP_QUERY && !payload.poll;
  const unsent = await ben.ops.missionOp("setCaliber", { caliber: 9 });
  assert.deepEqual([unsent.status, unsent.uncertain], ["noAnswer", true]);
  assert.equal(ana.ops.status(), null);
});

test("give makes a mission of a world journal that holds no record, and only of such a journal", async () => {
  const { server, ana, registries } = table();
  server.plain = new Map([["old", { id: "old", name: "Old notes", folderId: null, createdTime: 42 }]]);
  let seen = null;
  registries.ops.set("adoptJournal", {
    writes: ["journal", "campaign"],
    apply(current, { journalId, order }) {
      seen = current.target;
      return {
        journals: {
          [journalId]: {
            record: { name: "Old notes", state: "filed", objectives: [] },
            give: true,
            ...(order ? { name: "Old case", folderId: "shelf" } : {})
          }
        },
        ...(order ? { campaign: { order } } : {})
      };
    }
  });
  // With a second write the pair is stored first, so a write that fails in between is made again.
  server.failAt = 2;
  assert.equal((await ana.ops.missionOp("adoptJournal", { journalId: "old", order: ["old"] })).ok, true);
  assert.deepEqual(seen, { id: "old", name: "Old notes", folderId: null, createdTime: 42 });
  assert.equal(server.failAt, 0, "the journal write failed once");
  assert.equal(server.settings.mission.pending, null);
  // A name and a folder given with the record are written with it, and the record carries the name.
  assert.deepEqual(server.journals.get("old").record, { name: "Old case", state: "filed", objectives: [] });
  assert.deepEqual([server.journals.get("old").name, server.journals.get("old").folderId], ["Old case", "shelf"]);
  assert.deepEqual(server.settings.campaign.order, ["old"]);
  assert.equal(server.notices.filter(notice => notice.kind === "missingJournal").length, 0);
  // It holds a mission now: a second give is refused, as is one for a journal that is not there.
  for (const journalId of ["old", "nowhere", "paper"]) {
    const again = await ana.ops.missionOp("adoptJournal", { journalId });
    assert.deepEqual(
      [again.status, again.message],
      ["refused", "That journal is gone, or it already holds a mission."]
    );
  }
  assert.equal(seen, null, "a journal that has a record is no target");
  // A give with no record refuses the whole operation: its other writes are not made without it.
  registries.ops.set("emptyGive", {
    writes: ["journal", "campaign"],
    apply: () => ({ journals: { nowhere: { give: true } }, campaign: { order: ["nowhere"] } })
  });
  assert.equal((await ana.ops.missionOp("emptyGive")).status, "refused");
  assert.deepEqual(server.settings.campaign.order, ["old"]);
});

test("the stopped step is described for the GC's dialog: its number, its message and whether a part can be skipped", async () => {
  const { server, ana } = table();
  assert.equal(ana.ops.failure(), null);
  server.broken = "tinker";
  const stopped = await ana.ops.missionOp("start", { journalId: "paper", agents: ["rook", "tinker"] });
  assert.equal(stopped.status, "failed");
  const { run } = server.settings.mission.pending;
  assert.deepEqual(ana.ops.failure(), {
    op: "start",
    label: "Start",
    journalId: "paper",
    run,
    step: "agents",
    number: 5,
    of: server.settings.mission.pending.steps.length,
    message: "tinker: cannot write",
    canSkipPart: true,
    known: true
  });
  // A step this console's operation does not have is not shown as "step 0".
  server.settings.mission.pending.failed.step = "elsewhere";
  assert.deepEqual((({ known, step, number }) => [known, step, number])(ana.ops.failure()), [false, null, 0]);
  server.settings.mission.pending.failed.step = "agents";
  // Begun by a build with other steps: nothing about it is known here.
  server.settings.mission.pending.steps = ["one"];
  assert.deepEqual((({ known, step, number, canSkipPart }) => [known, step, number, canSkipPart])(ana.ops.failure()), [
    false,
    null,
    0,
    false
  ]);
});

test("a reconcile listener that throws is reported and the others, and the notice, still run", async () => {
  const { server, ana } = table();
  const seen = [];
  ana.ops.onReconcile(() => {
    throw new Error("listener broke");
  });
  ana.ops.onReconcile(report => seen.push(report.status));
  await ana.ops.reconcileMissions();
  assert.deepEqual(seen, ["done"]);
  assert.deepEqual(
    server.notices.map(notice => notice.kind).filter(kind => kind === "error" || kind === "reconciled"),
    ["error", "reconciled"]
  );
});

test("Apply here tells the lead only of a change that was made", async () => {
  const { server, ben } = table({ users: ["ana", "ben"] });
  const refused = await ben.ops.missionOp("addObjective", { journalId: "nowhere", title: "x" }, { applyHere: true });
  assert.equal(refused.status, "refused");
  assert.equal(server.notices.filter(notice => notice.kind === "appliedHere").length, 0);
});

test("a give repeated after something else gave the journal another record does not write over it", async () => {
  const { server, ana } = table();
  server.plain = new Map([["old", { id: "old", name: "Old notes", folderId: null, createdTime: 42 }]]);
  const ours = { name: "Old notes", state: "filed", objectives: [] };
  server.settings.mission.pending = {
    op: "addObjective",
    journalId: "old",
    by: "ana",
    at: 1,
    step: 0,
    then: [{ journal: { id: "old", record: ours, give: true } }, { setting: "campaign", patch: { order: ["old"] } }]
  };
  // A macro made a mission of it in the meantime.
  const theirs = { name: "Old notes", state: "planned", objectives: ["Theirs"] };
  server.journals.set("old", { ...server.plain.get("old"), record: theirs });
  server.plain.delete("old");
  assert.equal((await ana.ops.reconcileMissions()).status, "done");
  assert.deepEqual(server.journals.get("old").record, theirs);
  assert.deepEqual(server.settings.campaign.order, ["old"]);
  assert.deepEqual(
    server.notices.filter(notice => notice.kind === "journalTaken").map(notice => notice.journalId),
    ["old"]
  );
});
