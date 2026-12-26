/**
 * The usage periods a live mission import starts (#726): written under the lock every other period change takes, so a
 * session or scene another GC starts meanwhile is not lost, and an import that finds the lock busy can be resumed.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { CAMPAIGN_OPS } from "../module/apps/gc/missions/console/campaign/campaign-ops.mjs";
import { registerMissionOp } from "../module/apps/gc/missions/ops-core.mjs";
import { defaultMissionRecord, stateFields } from "../module/apps/gc/missions/record.mjs";
import { startUsagePeriod } from "../module/services/periods.mjs";
import { installLockedWorld } from "./lib/busy-character-world.mjs";
import { makeServer } from "./lib/missions-ops-world.mjs";

const live = { ...defaultMissionRecord(), name: "Cold Lantern", ...stateFields("active") };
const args = { journalId: "j1", record: live, sceneState: { storySceneId: "s1", dramatic: true } };
const BEFORE = { mission: "m1", session: "s1", scene: "sc1", sceneSequence: 4 };

/** A world with real resource locks, and the write path of the lead GC over the same settings. */
async function inWorld(body, settings = {}) {
  const table = await installLockedWorld({ settings: { sceneState: {}, campaign: {}, seasons: {}, ...settings } });
  try {
    const server = makeServer({
      journals: { j1: { name: "Cold Lantern", record: { ...live, ...stateFields("planned") } } }
    });
    table.world.settings.mission = server.settings.mission;
    server.settings = table.world.settings;
    const ops = new Map();
    registerMissionOp("adoptImportedMission", CAMPAIGN_OPS.adoptImportedMission, { into: ops });
    const { ops: engine } = server.client("ana", { registries: { ops, effects: new Map() } });
    await body({ table, server, engine, settings: server.settings });
  } finally {
    table.restore();
  }
}

/** The import stopped at its period step with nothing written, and still knows what it has to do. */
function assertWaiting(settings, answer) {
  assert.equal(answer.status, "failed", JSON.stringify(answer));
  assert.equal(answer.step, "period");
  assert.equal(settings.mission.pending.op, "adoptImportedMission");
  assert.equal(settings.mission.pending.journalId, "j1");
  assert.equal(settings.mission.missionId, null);
}

/** The import is done: the mission is in play and the periods are the ones it was given. */
function assertAdopted(settings) {
  assert.equal(settings.mission.pending, null);
  assert.equal(settings.mission.missionId, "j1");
  assert.equal(settings.usagePeriods.mission, settings.mission.periodKey);
  assert.equal(settings.usagePeriods.missionCareerLevels.mission, settings.mission.periodKey);
}

test("a session another GC starts during the import is kept, and the import finishes after it", async () => {
  await inWorld(async ({ table, engine, settings }) => {
    // Another GC's client is part way through starting a session: it has read the periods and not yet written them.
    const free = table.holdGCDice();
    const theirs = { ...structuredClone(settings.usagePeriods), session: "s2" };
    const stopped = await engine.missionOp("adoptImportedMission", args);
    assert.deepEqual(settings.usagePeriods, BEFORE, "the import wrote nothing while the other GC held the lock");
    assertWaiting(settings, stopped);
    assert.match(stopped.message, /a resource transaction is in progress/);
    settings.usagePeriods = theirs;

    // Still busy: a repair leaves it waiting, as resumable as before.
    assertWaiting(settings, await engine.reconcileMissions());
    assert.deepEqual(settings.usagePeriods, theirs);

    free();
    assert.equal((await engine.reconcileMissions()).status, "done");
    assertAdopted(settings);
    assert.equal(settings.usagePeriods.session, "s2", "the other GC's session is still the one running");
    assert.equal(settings.usagePeriods.sceneSequence, 5);
    assert.equal(settings.sceneState.scene, settings.usagePeriods.scene);
    assert.equal(settings.sceneState.storySceneId, "s1");
  });
});

test("a period change asked for while the import writes its own waits for it", async () => {
  await inWorld(async ({ server, engine, settings }) => {
    const write = server.write;
    let other = null;
    server.write = (kind, detail) => {
      if (detail.key === "usagePeriods") other ??= startUsagePeriod("scene").catch(error => error);
      return write(kind, detail);
    };
    assert.equal((await engine.missionOp("adoptImportedMission", args)).ok, true);
    const refused = await other;
    assert.equal(refused?.name, "Refusal", "it was asked for on periods that are no longer the stored ones");
    assert.match(refused.message, /changed/);
    assertAdopted(settings);
  });
});

test("a repair after a crash does not end a scene another GC began since", async () => {
  await inWorld(async ({ server, engine, settings }) => {
    const write = server.write;
    // The periods are saved, then this console stops before it can note the step as done.
    let landed = false;
    server.write = (kind, detail) => {
      if (landed) throw new Error("The console closed.");
      if (detail.key === "usagePeriods") landed = true;
      return write(kind, detail);
    };
    await engine.missionOp("adoptImportedMission", args).catch(() => null);
    server.write = write;
    assert.equal(settings.mission.pending.step, 0);
    const imported = structuredClone(settings.usagePeriods);
    assert.equal(imported.sceneSequence, 5);

    const next = await startUsagePeriod("scene");
    settings.sceneState = { scene: next.scene, dramatic: false, dcBoosts: 1 };
    assert.equal((await engine.reconcileMissions()).status, "done");
    assertAdopted(settings);
    assert.deepEqual(settings.usagePeriods, { ...imported, scene: next.scene, sceneSequence: 6 });
    assert.deepEqual(settings.sceneState, { scene: next.scene, dramatic: false, dcBoosts: 1 });
  });
});

test("an interrupted GC payment or start holds the import up, and it finishes once that is reviewed", async () => {
  for (const [key, review, message] of [
    ["gcActionDice", { settlementReview: { needsReview: true } }, /interrupted GC payment/],
    ["usagePeriodReview", { needsReview: true }, /interrupted start/]
  ])
    await inWorld(
      async ({ engine, settings }) => {
        const stopped = await engine.missionOp("adoptImportedMission", args);
        assertWaiting(settings, stopped);
        assert.match(stopped.message, message);
        assert.deepEqual(settings.usagePeriods, BEFORE);
        settings[key] = {};
        assert.equal((await engine.reconcileMissions()).status, "done");
        assertAdopted(settings);
      },
      { [key]: review }
    );
});
