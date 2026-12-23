// A player's request to settle XP outlives the GC it was sent to (#613): the GC who leads next opens the prompt.
import test from "node:test";
import assert from "node:assert/strict";

const hooks = new Map();
globalThis.Hooks = {
  on: (name, fn) => void hooks.set(name, [...(hooks.get(name) ?? []), fn]),
  once: () => {},
  off: () => {},
  callAll: (name, ...args) => void (hooks.get(name) ?? []).forEach(fn => fn(...args))
};
let ids = 0;
globalThis.foundry = { utils: { randomID: () => `id${(ids += 1)}` } };
const users = new Map();
const user = (id, { isGM = false, active = true } = {}) => users.set(id, { id, name: id, isGM, active }).get(id);
const whispers = [];
globalThis.ChatMessage = { create: async data => void whispers.push(data) };
const record = {
  name: "Cold Lantern",
  state: "ended",
  ended: true,
  reportPosted: true,
  periodKey: "p1",
  team: ["a1"],
  playedOrder: 1
};
const journal = { id: "j1", name: "Cold Lantern", flags: { spycraft2: { mission: record } } };
globalThis.game = {
  user: user("gc2", { isGM: true }),
  users: { get: id => users.get(id), activeGM: null },
  journal: { get: id => (id === "j1" ? journal : undefined), [Symbol.iterator]: () => [journal][Symbol.iterator]() },
  settings: { get: (scope, key) => (key === "usagePeriods" ? { mission: "p1" } : {}) },
  actors: new Map(),
  messages: new Map()
};
game.users.activeGM = game.user;

const { REQUEST_TTL_MS, projectedReports, reportKey, requestCarry } =
  await import("../module/apps/gc/missions/plans/pending-reports.mjs");
const { registerReportCardSettler } = await import("../module/apps/gc/missions/console/wrapup/report-card-hooks.mjs");
const { reportPatch } = await import("../module/apps/gc/missions/console/wrapup/pending-reports.mjs");
const { settlePromptOpen } = await import("../module/apps/gc/missions/console/wrapup/settle-request.mjs");

const key = reportKey("j1", "p1");
const missions = [{ journalId: "j1", name: "Cold Lantern", record, held: true }];
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** An agent whose stored map holds a request `player` made of the GC `holder`. */
function agent(id, { holder = "gc1", owners = ["player"], requestedAt = Date.now() - 1000 } = {}) {
  const actor = {
    id,
    name: id,
    type: "agent",
    system: { missionXPRewards: {} },
    flags: {
      spycraft2: {
        pendingMissionReports: {
          [key]: {
            journalId: "j1",
            periodKey: "p1",
            missionName: "Cold Lantern",
            status: "pending",
            order: 1,
            requestedAt,
            requestedBy: "player",
            ...(holder ? { requestedOf: holder } : {})
          }
        }
      }
    },
    updates: [],
    testUserPermission: asker => owners.includes(asker?.id),
    async update(patch) {
      actor.updates.push(patch);
      const entry = actor.flags.spycraft2.pendingMissionReports[key];
      for (const [path, value] of Object.entries(patch)) {
        const field = path.split(".").at(-1);
        if (path.includes("-=") || value === null || value?.constructor?.name === "ForcedDeletion")
          delete entry[field.replace("-=", "")];
        else entry[field] = value;
      }
    }
  };
  record.team = [...new Set([...record.team, id])];
  game.actors.set(id, actor);
  return actor;
}
const entryOf = actor => actor.flags.spycraft2.pendingMissionReports[key];

test("the GC who leads next keeps, takes over or drops a request by who holds its prompt", () => {
  const now = 1_000_000,
    entry = { status: "pending", requestedAt: now - 1000, requestedBy: "player", requestedOf: "gc1" };
  const facts = { me: "gc2", now, activeGC: id => id === "gc1" };
  assert.equal(requestCarry(entry, facts), "keep", "its GC is still connected and holds the prompt");
  assert.equal(requestCarry(entry, { ...facts, activeGC: () => false }), "adopt", "its GC left");
  assert.equal(requestCarry({ ...entry, requestedOf: "gc2" }, facts), "adopt", "this GC reloaded and lost the prompt");
  assert.equal(requestCarry({ ...entry, requestedOf: undefined }, facts), "adopt", "a mark from before holders");
  assert.equal(requestCarry(entry, { ...facts, activeGC: () => false, closedHere: true }), "drop");
  assert.equal(requestCarry({ ...entry, requestedAt: now - REQUEST_TTL_MS }, facts), "drop", "it has had its time");
  assert.equal(requestCarry({ status: "pending" }, facts), "drop");
  // The mark is stamped by another GC's clock: one a little ahead of this client's is a request made just now.
  assert.equal(requestCarry({ ...entry, requestedAt: now + 5_000 }, facts), "keep");
  assert.equal(requestCarry({ ...entry, requestedAt: now + 5_000 }, { ...facts, activeGC: () => false }), "adopt");
  assert.equal(requestCarry({ ...entry, requestedAt: now + 60 * 60_000 }, facts), "drop", "not a clock difference");
});

test("a kept mark carries its holder, and the rule is asked with the stored entry", () => {
  const current = {
    [key]: {
      ...projectedReports(missions, { id: "a1", rewards: {} })[key],
      requestedAt: 5,
      requestedBy: "player",
      requestedOf: "gc1"
    }
  };
  const seen = [];
  const kept = projectedReports(
    missions,
    { id: "a1", rewards: {} },
    { current, open: (k, entry) => seen.push([k, entry.requestedOf]) > 0 }
  );
  assert.deepEqual(seen, [[key, "gc1"]]);
  assert.deepEqual([kept[key].requestedAt, kept[key].requestedBy, kept[key].requestedOf], [5, "player", "gc1"]);
});

test("a request whose GC left is opened on the new lead's console and its mark stays", async () => {
  user("gc1", { isGM: true, active: false });
  user("player");
  let close;
  const opened = [];
  registerReportCardSettler((actorId, report) => {
    opened.push([actorId, report.journalId, report.periodKey]);
    return new Promise(resolve => (close = resolve));
  });
  const actor = agent("a1");
  assert.equal(reportPatch(actor, missions, "p1"), null, "the mark is not taken off");
  assert.equal(settlePromptOpen("a1", key), true);
  await tick();
  assert.deepEqual(opened, [["a1", "j1", "p1"]]);
  assert.equal(entryOf(actor).requestedOf, "gc2", "the mark now names the GC who holds the prompt");
  assert.equal(entryOf(actor).requestedBy, "player");
  assert.deepEqual(whispers, [], "the player is not told anything: the control kept waiting");
  // A second pass while it is open opens nothing more.
  assert.equal(reportPatch(actor, missions, "p1"), null);
  await tick();
  assert.equal(opened.length, 1);
  // The GC closes the prompt without settling: the request is over and is not opened again.
  close(null);
  await tick();
  await tick();
  assert.equal(settlePromptOpen("a1", key), false);
  assert.equal("requestedAt" in entryOf(actor), false);
  assert.equal("requestedOf" in entryOf(actor), false);
  assert.equal(reportPatch(actor, missions, "p1"), null);
  assert.equal(opened.length, 1);
});

test("a prompt this GC closed is not opened again when its mark could not be taken off", async () => {
  let close;
  const opened = [];
  registerReportCardSettler(actorId => {
    opened.push(actorId);
    return new Promise(resolve => (close = resolve));
  });
  const actor = agent("a2");
  assert.equal(reportPatch(actor, missions, "p1"), null);
  await tick();
  const update = actor.update;
  actor.update = async () => {
    throw new Error("not written");
  };
  close(null);
  await tick();
  await tick();
  actor.update = update;
  assert.equal(Number.isFinite(entryOf(actor).requestedAt), true, "the mark is still stored");
  const patch = reportPatch(actor, missions, "p1");
  assert.ok(patch && Object.keys(patch).some(path => path.includes("requestedAt")), "the upkeep takes it off");
  assert.deepEqual(opened, ["a2"]);
});

test("a request another connected GC still holds is left with that GC", async () => {
  users.get("gc1").active = true;
  const opened = [];
  registerReportCardSettler(actorId => void opened.push(actorId));
  const actor = agent("a3");
  assert.equal(reportPatch(actor, missions, "p1"), null);
  await tick();
  assert.deepEqual(opened, []);
  assert.equal(entryOf(actor).requestedOf, "gc1");
  users.get("gc1").active = false;
});

test("a request that can no longer be asked ends with a line to the player who asked", async () => {
  const opened = [];
  registerReportCardSettler(actorId => void opened.push(actorId));
  whispers.length = 0;
  const actor = agent("a4", { owners: [] });
  const patch = reportPatch(actor, missions, "p1");
  assert.ok(patch && Object.keys(patch).some(path => path.includes("requestedAt")), "the mark comes off");
  await tick();
  assert.deepEqual(opened, []);
  assert.equal(whispers.length, 1);
  assert.deepEqual(whispers[0].whisper, ["player"]);
  assert.match(
    whispers[0].content,
    /Your request to settle a4.{1,6}s XP ended when the GC changed: Only an owner of that agent can ask\./
  );
});

test("a mark that has had its time is taken off without a prompt or a line", async () => {
  const opened = [];
  registerReportCardSettler(actorId => void opened.push(actorId));
  whispers.length = 0;
  const actor = agent("a5", { requestedAt: Date.now() - REQUEST_TTL_MS - 1 });
  assert.ok(reportPatch(actor, missions, "p1"));
  await tick();
  assert.deepEqual([opened, whispers], [[], []]);
});
