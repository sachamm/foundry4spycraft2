/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A usage period that cannot start, or be taken back, because a character is busy (#632): the period service refuses,
 * and Next story scene, its Undo, Begin session and an older Next scene note's Undo all stop instead of going on as
 * if the period had moved. Start's own test is in test-missions-start-op.mjs.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { installLockedWorld } from "./lib/busy-character-world.mjs";
import { makeServer } from "./lib/missions-ops-world.mjs";
import { mission } from "./lib/missions-story-fixture.mjs";

const BUSY = /: a resource transaction is in progress\. Try again in a moment\./;
const refusedAsBusy = name => error => {
  assert.equal(error.name, "Refusal", `${error.name}: ${error.message}`);
  assert.match(error.message, BUSY);
  assert.ok(error.message.startsWith(`${name}: `), error.message);
  return true;
};
const periodsNow = () => structuredClone(game.settings.get("spycraft2", "usagePeriods"));

test("a period does not start, and a scene is not taken back, while a character or the GC's dice are busy", async () => {
  const table = await installLockedWorld();
  const { startUsagePeriod, revertScenePeriod } = await import("../module/services/periods.mjs");
  try {
    const before = periodsNow();
    for (const period of ["mission", "session", "scene"]) {
      const free = table.hold(table.actors[1]);
      await assert.rejects(startUsagePeriod(period), refusedAsBusy("Gannet"));
      free();
      // The GC's own dice are locked on the oldest character, apart from that character's resources.
      const freeDice = table.holdGCDice();
      await assert.rejects(startUsagePeriod(period), refusedAsBusy("Kestrel"));
      freeDice();
    }
    assert.deepEqual(periodsNow(), before, "nothing moved");
    assert.deepEqual(
      table.actors.map(actor => actor.system.actionDice.value),
      [2, 2],
      "no session dice were handed out"
    );
    // The caller says so, once: the service itself puts nothing on screen.
    assert.deepEqual(table.world.notices, []);

    const started = await startUsagePeriod("scene");
    assert.equal(started.sceneSequence, 5);
    const change = { before: { scene: before.scene, sceneSequence: before.sceneSequence }, after: started.scene };
    const free = table.hold(table.actors[0]);
    await assert.rejects(revertScenePeriod(change), refusedAsBusy("Kestrel"));
    free();
    const freeDice = table.holdGCDice();
    await assert.rejects(revertScenePeriod(change), refusedAsBusy("Kestrel"));
    freeDice();
    assert.deepEqual(periodsNow(), started, "the scene was not taken back");
    assert.deepEqual(table.world.notices, []);
    assert.deepEqual(await revertScenePeriod(change), before);
  } finally {
    table.restore();
  }
});

test("Next story scene and its Undo stop at the scene period while a character is busy, and finish once it is free", async () => {
  const playing = { scene: "sc1", storySceneId: "a2", dramatic: false };
  const table = await installLockedWorld({ settings: { sceneState: playing, campaign: {}, mission: {} } });
  const { nextStorySceneDigest, scenePeriodNow } =
    await import("../module/apps/gc/missions/plans/next-story-scene-ops.mjs");
  try {
    const record = mission();
    const server = makeServer({
      mission: { ...record, missionId: "j1", rev: 3, pending: null },
      journals: { j1: { name: "Cold Lantern", record } }
    });
    // One store for the write path and for what the effects read through `game.settings`.
    Object.assign(table.world.settings, { mission: server.settings.mission, seasons: {} });
    server.settings = table.world.settings;
    // No registries given: the operations and effects the system itself registered.
    const engine = server.client("ana").ops;
    const before = periodsNow();
    const args = { fromId: "a2", next: { id: "a4" }, session: "s1", at: 3600, scenePeriod: scenePeriodNow() };
    const digest = nextStorySceneDigest(server.settings.mission, server.settings.sceneState);

    let free = table.hold(table.actors[1]);
    const stopped = await engine.missionOp("nextStoryScene", args, { digest });
    assert.equal(stopped.status, "failed", JSON.stringify(stopped));
    assert.match(stopped.message, BUSY);
    assert.deepEqual(periodsNow(), before, "no scene period started");
    assert.deepEqual(server.settings.sceneState, playing, "the scene state is still the running scene's");
    assert.ok(!server.settings.mission.pending.notes?.period, "the step is not recorded as done");
    assert.equal(table.world.messages.length, 0, "no Undo note for a step that has not finished");
    free();
    assert.equal((await engine.reconcileMissions()).status, "done");
    const started = periodsNow();
    assert.equal(started.sceneSequence, before.sceneSequence + 1);
    assert.notEqual(started.scene, before.scene);
    assert.deepEqual(server.settings.sceneState, {
      dramatic: false,
      source: null,
      storySceneId: "a4",
      dcBoosts: 0,
      scene: started.scene
    });
    assert.equal(server.settings.mission.pending, null);
    const note = table.world.messages.at(-1).flags.spycraft2.missionUndo;
    assert.deepEqual(note.args.period, {
      before: { scene: before.scene, sceneSequence: before.sceneSequence },
      after: started.scene
    });

    free = table.hold(table.actors[0]);
    const kept = await engine.missionOp("undoNextStoryScene", note.args);
    assert.equal(kept.status, "failed", JSON.stringify(kept));
    assert.match(kept.message, BUSY);
    assert.deepEqual(periodsNow(), started, "the scene period was not taken back");
    assert.equal(server.settings.sceneState.scene, started.scene, "so the scene state was not put back either");
    assert.ok(!server.settings.mission.pending.notes?.reverted);
    free();
    assert.equal((await engine.reconcileMissions()).status, "done");
    assert.deepEqual(periodsNow(), before);
    assert.deepEqual(server.settings.sceneState, playing);
  } finally {
    table.restore();
  }
});

test("Begin session leaves the GC's dice as they are while a character is busy", async () => {
  const pool = { value: 3, session: "s1", playersPresent: 2, caliber: 1 };
  const table = await installLockedWorld({
    settings: { gcActionDice: pool, sceneState: {}, campaign: {}, mission: {} },
    dialog: () => ({ present: "2" })
  });
  // The console's shell is an application of Foundry's: its base classes only need to exist here.
  foundry.applications.sidebar = { AbstractSidebarTab: class {} };
  Object.assign(foundry.applications.api, { ApplicationV2: class {}, HandlebarsApplicationMixin: Base => Base });
  game.journal = new Map();
  await import("../module/apps/gc/missions/console/start/index.mjs");
  const { consoleAction } = await import("../module/apps/gc/missions/console/registry.mjs");
  try {
    const before = periodsNow();
    const said = [];
    const app = { announce: text => said.push(text) };
    const free = table.hold(table.actors[1]);
    await assert.rejects(consoleAction("beginSession")(null, null, app), refusedAsBusy("Gannet"));
    assert.deepEqual(periodsNow(), before, "no session began");
    assert.deepEqual(game.settings.get("spycraft2", "gcActionDice"), pool, "the GC's dice were not replaced");
    assert.deepEqual(said, [], "and the console does not say a session has begun");
    free();
    assert.equal(await consoleAction("beginSession")(null, null, app), true);
    assert.notEqual(periodsNow().session, before.session);
    assert.equal(game.settings.get("spycraft2", "gcActionDice").session, periodsNow().session);
    assert.equal(said.length, 1);
  } finally {
    table.restore();
  }
});

test("an older Next scene note is not used up while a character is busy, and can be undone once it is free", async () => {
  const table = await installLockedWorld({ settings: { sceneState: { scene: "sc2", dramatic: true } } });
  const { applyUndo } = await import("../module/apps/undo.mjs");
  const { startUsagePeriod } = await import("../module/services/periods.mjs");
  try {
    const before = periodsNow();
    const started = await startUsagePeriod("scene");
    // As the Next scene button of the earlier console left it: the note holds the scene period and nothing else.
    const flags = {
      spycraft2: {
        undo: {
          label: "Next scene",
          entries: [],
          nextScene: {
            before: { scene: before.scene, sceneSequence: before.sceneSequence },
            after: started.scene,
            counted: false,
            sceneState: null
          }
        }
      }
    };
    const message = {
      id: "note1",
      author: game.user,
      flags,
      async update(change) {
        for (const [path, value] of Object.entries(change)) {
          const keys = path.split(".");
          keys.slice(0, -1).reduce((at, key) => (at[key] ??= {}), this)[keys.at(-1)] = value;
        }
      }
    };
    const free = table.hold(table.actors[0]);
    await assert.rejects(applyUndo(message), refusedAsBusy("Kestrel"));
    assert.deepEqual(periodsNow(), started, "the scene was not taken back");
    assert.ok(!message.flags.spycraft2.undo.done, "so the note can still be undone");
    free();
    await applyUndo(message);
    assert.deepEqual(periodsNow(), before);
    assert.equal(message.flags.spycraft2.undo.done, true);
  } finally {
    table.restore();
  }
});
