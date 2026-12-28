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
  maps[1].name = "Exit";
  assert.notEqual(preview(["b"]).signature, next.signature);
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
  globalThis.ChatMessage = { create: async () => {} };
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
