import test from "node:test";
import { escapeHTML } from "./lib/fake-foundry.mjs";
import assert from "node:assert/strict";
import { sceneHandoff } from "../module/apps/gc/missions/console/play/play-view.mjs";
import { primaryAction } from "../module/apps/gc/missions/console/shell-view.mjs";
import { wrapupModel } from "../module/apps/gc/missions/console/wrapup/model.mjs";
import { defaultMissionRecord } from "../module/apps/gc/missions/record.mjs";
globalThis.foundry = { utils: { randomID: () => "run", escapeHTML } };
const { activateStoryMap, moveStoryClock, startStoryPeriod } =
  await import("../module/apps/gc/missions/plans/next-story-scene-ops.mjs");
import {
  advanceClock,
  clockEvents,
  nearestDue,
  setClockDateDialog,
  announceDueHazards,
  checkTimers
} from "../module/apps/game-clock.mjs";
import { systemDialog } from "../module/apps/dialog-theme.mjs";
import { presetDuration, createTimer } from "../module/rules/timers.mjs";
import { rowConditions } from "../module/apps/gc/console-turn.mjs";

test("the preview binds the player map, destination, visibility, resets and unchanged clock", () => {
  const maps = [
    { id: "a", name: "Port", active: true },
    { id: "b", name: "Gate" }
  ];
  const preview = links => sceneHandoff({ maps: links }, maps, maps[1]);
  const next = preview(["b"]);
  assert.equal(next.clear, true);
  assert.match(next.viewing, /GC viewing: Gate.*Players viewing: Port/);
  assert.match(next.preview, /players switch to Gate.*reset.*damage clears.*clock stays/);
  for (const links of [[], ["x"], ["a", "b"], ["b", "x"]]) assert.equal(preview(links).clear, false);
  maps[1].name = "Port";
  const sole = preview(["b"]);
  assert.equal(sole.clear, true);
  assert.match(sole.viewing, /GC viewing: Port \(b\).*Players viewing: Port \(a\)/);
  assert.match(sole.preview, /switch to Port \(b\)/);
  assert.deepEqual(
    preview(["a", "b"]).links.map(link => link.label),
    ["Port (a)", "Port (b)"]
  );
  assert.notEqual(preview(["b"]).signature, next.signature);
});

test("expiry retries rejected and cancelled whispers after deletion and reload without repeating cleanup", async t => {
  const { users, actors, user } = world();
  users.push(user, { id: "owner" }, { id: "other" });
  users.activeGM = { isSelf: true };
  const storage = new Map();
  globalThis.sessionStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
  const actor = { uuid: "Actor.pat", name: "Pat", testUserPermission: u => u.id === "owner" };
  actors.push(actor);
  globalThis.fromUuidSync = id => (id === actor.uuid ? actor : null);
  let deletes = 0;
  const effect = {
    actor,
    uuid: "Actor.pat.ActiveEffect.c",
    name: "<Stunned>",
    flags: { spycraft2: { timed: true } },
    duration: { expired: true },
    async delete() {
      deletes++;
      actor.effects = [];
    }
  };
  actor.effects = [effect];
  const posts = [];
  t.mock.method(console, "error", () => {});
  globalThis.ChatMessage = {
    getSpeaker: () => ({}),
    async create(data) {
      posts.push(data);
      if (posts.length === 1) throw Error("offline");
      if (posts.length === 2) return null;
      return { id: "sent" };
    }
  };
  const clock = await import("../module/apps/game-clock.mjs?beforeExpiryReload");
  await clock.sweepTimedConditions();
  assert.equal(deletes, 1);
  assert.equal(posts.length, 1);
  const reloaded = await import("../module/apps/game-clock.mjs?afterExpiryReload");
  await reloaded.sweepTimedConditions();
  assert.equal(posts.length, 2);
  assert.deepEqual(posts[1].whisper, ["gc", "owner"]);
  actor.testUserPermission = () => false;
  await Promise.all([reloaded.sweepTimedConditions(), reloaded.sweepTimedConditions()]);
  await reloaded.sweepTimedConditions();
  assert.equal(posts.length, 3);
  assert.equal(deletes, 1);
  assert.deepEqual(posts[2].whisper, ["gc"]);
  assert.match(posts[2].content, /&lt;Stunned&gt;/);
});

function world() {
  const scenes = [];
  scenes.get = id => scenes.find(scene => scene.id === id);
  globalThis.game = {
    world: { id: "w" },
    actors: [],
    scenes,
    users: [],
    user: {
      isGM: true,
      id: "gc",
      flags: { spycraft2: {} },
      async setFlag(ns, k, v) {
        this.flags[ns][k] = v;
      }
    },
    settings: { get: () => null },
    time: {
      worldTime: 30,
      async advance(by) {
        this.worldTime += by;
      }
    }
  };
  return game;
}

test("a persisted map failure resumes after the clock and period, even after a later clock correction", async () => {
  const { scenes, time } = world();
  const pending = { notes: { period: true, periodAfter: "p2" } };
  const tools = {
    read: () => ({ setting: { pending } }),
    patchPending: async patch => Object.assign(pending, structuredClone(patch))
  };
  const repair = async () => {
    await startStoryPeriod({}, tools);
    await moveStoryClock({ to: 90 }, tools);
    await activateStoryMap({ sceneId: "b" }, tools);
  };
  scenes.push({ id: "a", active: true });
  await assert.rejects(repair, /missing/);
  assert.equal(time.worldTime, 90);
  assert.equal(pending.notes.mapPending, "b");
  pending.skipRest = true;
  await repair();
  delete pending.skipRest;
  const map = { id: "b", activate: async () => {} };
  scenes.push(map);
  await assert.rejects(repair, /did not switch/);
  assert.equal(pending.notes.mapFrom, "a");
  time.worldTime = 60;
  let activations = 0;
  map.activate = async () => {
    activations++;
    map.active = true;
  };
  await repair();
  await repair();
  assert.equal(activations, 1);
  assert.equal(time.worldTime, 60);
  assert.equal(pending.notes.periodAfter, "p2");
  assert.equal(pending.notes.mapMoved, true);
});

test("inline presets, combatant countdown, private expiry preview and knockout exception", async t => {
  const { actors, time } = world();
  assert.deepEqual(presetDuration("three"), { value: 3, units: "rounds" });
  assert.equal(presetDuration(""), null);
  const actor = {
    name: "Pat",
    isOwner: true,
    system: { wounds: { value: 0, max: 5 } },
    statuses: new Set(["unconscious"]),
    effects: [
      {
        name: "Knockout",
        flags: { spycraft2: { timed: true } },
        statuses: new Set(["unconscious"]),
        duration: { value: 3, label: "2 rounds", secondsRemaining: 12 }
      }
    ]
  };
  actors.push(actor, { ...actor, name: "Hidden", isOwner: false });
  assert.match(rowConditions(actor)[0], /2 rounds left/);
  assert.equal(clockEvents().length, 1);
  assert.match(nearestDue(), /Pat.*stays.*12 s/);
  t.mock.method(systemDialog, "confirm", async ({ content }) => {
    assert.match(content, /Knockout/);
    assert.doesNotMatch(content, /Hidden/);
    return false;
  });
  assert.equal(await advanceClock(3600), null);
  assert.equal(time.worldTime, 30);
});

test("calendar labels leave world time alone and stale or overlapping steps do not repeat", async t => {
  const { time, settings } = world();
  time.calendar = { months: { values: [{ name: "Jan", days: 31 }] }, componentsToTime: () => 500 };
  game.i18n = { localize: x => x };
  t.mock.method(systemDialog, "input", async () => ({ year: 2028, month: 0, day: 1, hour: 0, minute: 0 }));
  settings.set = async (ns, key, data) => assert.deepEqual(data, { epoch: 470 });
  await setClockDateDialog();
  assert.equal(time.worldTime, 30);
  await Promise.all([advanceClock(6, 30), advanceClock(6, 30)]);
  await advanceClock(6, 30);
  assert.equal(time.worldTime, 36);
});

test("ready and clock updates share timer and onset receipts", async () => {
  const { actors, user } = world();
  const receipts = new Map();
  globalThis.sessionStorage = { getItem: key => receipts.get(key), setItem: (key, value) => receipts.set(key, value) };
  const notices = [];
  globalThis.ui = { notifications: { info: message => notices.push(message) } };
  globalThis.ChatMessage = { create: async () => ({ id: "posted" }) };
  actors.push({
    uuid: "A",
    name: "Pat",
    isOwner: true,
    system: { hazards: { contagions: { c: { id: "c", dueAt: 20 } } } }
  });
  user.flags.spycraft2.timers = [createTimer({ id: "t", label: "Tea", count: 1, unit: "round" }, 0)];
  await Promise.all([checkTimers(), checkTimers()]);
  announceDueHazards();
  announceDueHazards();
  const reloaded = await import("../module/apps/game-clock.mjs?reconnect");
  await reloaded.checkTimers();
  reloaded.announceDueHazards();
  assert.equal(notices.length, 2);
  assert.equal(user.flags.spycraft2.timers[0].notified, true);
});

test("Wrap-up resolves writes, requests, reports, individual settlements and standing before filing", () => {
  const record = { ...defaultMissionRecord(), team: ["a", "b"] };
  const options = {
    record,
    setting: "ended",
    team: [{ id: "a" }, { id: "b" }],
    interrupted: true,
    requests: 1,
    possessions: 1
  };
  const next = () => primaryAction({ view: "wrapup", setting: "ended", outstanding: wrapupModel(options).outstanding });
  assert.equal(next().action, "repairWrapup");
  options.interrupted = false;
  assert.equal(next().action, "answerWrapup");
  options.requests = 0;
  assert.equal(next().action, "possessionsWrapup");
  options.possessions = 0;
  assert.equal(next().action, "postXPReport");
  record.reportPosted = true;
  assert.deepEqual(next(), { action: "settleAgent", key: "a" });
  const agents = wrapupModel({ ...options, primary: next() }).steps.find(step => step.id === "settle").agents;
  assert.deepEqual(
    agents.map(agent => agent.buttons[0].cls),
    ["gc-primary", ""]
  );
  record.settleWaived = { a: true, b: true };
  assert.equal(next().action, "awardStanding");
  record.standingPaid = { a: true, b: true };
  assert.equal(next().action, "fileMission");
});

test("a failed chat delivery stays due until one successful retry for both timer kinds", async t => {
  const { actors, user } = world();
  const timer = { userId: "gc", notified: false };
  const effect = {
    name: "Light",
    uuid: "Actor.a.ActiveEffect.t",
    flags: { spycraft2: { timer } },
    duration: { expired: true },
    _source: { duration: { value: 1, units: "minutes" } },
    isOwner: true,
    async update() {
      timer.notified = true;
    }
  };
  actors.push({ effects: [effect] });
  user.flags.spycraft2.timers = [createTimer({ id: "retry", label: "Tea", count: 1, unit: "round" }, 0)];
  let fail = true,
    delivered = 0,
    notices = 0;
  t.mock.method(console, "error", () => {});
  globalThis.ui = { notifications: { info: () => notices++ } };
  globalThis.ChatMessage = {
    create: async () => {
      if (fail === "cancel") return undefined;
      if (fail) throw Error("offline");
      return { id: String(++delivered) };
    }
  };
  await checkTimers();
  assert.equal(timer.notified, false);
  assert.equal(user.flags.spycraft2.timers[0].notified, false);
  fail = "cancel";
  await checkTimers();
  assert.equal(timer.notified, false);
  assert.equal(user.flags.spycraft2.timers[0].notified, false);
  fail = false;
  await Promise.all([checkTimers(), checkTimers()]);
  await checkTimers();
  assert.equal(timer.notified, true);
  assert.equal(user.flags.spycraft2.timers[0].notified, true);
  assert.deepEqual([delivered, notices], [2, 2]);
});

test("declining a scene clock jump reopens the scene with its unsaved note", async t => {
  const { mission } = await import("./lib/missions-story-fixture.mjs");
  const { openNextStoryScene } = await import("../module/apps/gc/missions/console/play/dialogs.mjs");
  const { settings, user, time } = world();
  const record = mission();
  record.storyScenes.a3.maps = ["missing", "m1", "m2"];
  game.scenes.push({ id: "m1", name: "Hall" }, { id: "m2", name: "Hall" });
  settings.get = (ns, key) =>
    ({ mission: record, usagePeriods: { scene: "p1" }, sceneState: { scene: "p1", storySceneId: "a2" } })[key];
  user.flags.spycraft2.timers = [createTimer({ id: "due", label: "Tea", count: 1, unit: "minute" }, 0)];
  foundry.applications = { handlebars: { renderTemplate: async () => "scene" } };
  t.mock.method(systemDialog, "confirm", async () => false);
  let opens = 0;
  const field = { value: "", addEventListener() {} };
  t.mock.method(systemDialog, "input", async options => {
    if (++opens === 1) {
      const original = globalThis.FormData;
      const form = { querySelectorAll: () => [] };
      const values = new original();
      values.set("next", "a3");
      values.set("note", "Keep this line");
      values.set("clock", "on");
      values.set("clockStep", "3600");
      globalThis.FormData = class {
        constructor() {
          return values;
        }
      };
      try {
        const read = map => {
          values.set("activateMap", map);
          return options.ok.callback(null, { form });
        };
        assert.equal(read("missing").mapChosen, false);
        assert.equal(read("m2").activateMap, "m2");
        const stay = read("stay");
        assert.equal(stay.activateMap, null);
        assert.equal(stay.mapChosen, true);
        return stay;
      } finally {
        globalThis.FormData = original;
      }
    }
    assert.match(options.content, /Time did not advance/);
    options.render(null, { element: { querySelector: selector => (selector === '[name="note"]' ? field : null) } });
    return null;
  });
  await openNextStoryScene();
  assert.equal(opens, 2);
  assert.equal(field.value, "Keep this line");
  assert.equal(time.worldTime, 30);
});
