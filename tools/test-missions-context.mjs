/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/** The new console's world reader (`console/context.mjs`) over a stubbed world: the real mapping from the mission
 * setting, the mission journals, the GC's dice, a fight and the team to what the frame shows. */
import test from "node:test";
import assert from "node:assert/strict";

const HOUR = 3600000;
const world = { settings: {}, journals: [], actors: [], combat: null };
const journal = (id, name, mission) => ({
  id,
  name,
  pack: null,
  folder: null,
  flags: { spycraft2: { mission } },
  getFlag: (scope, key) => (scope === "spycraft2" ? { mission }[key] : undefined)
});
globalThis.game = {
  user: { isGM: true },
  settings: { get: (scope, key) => world.settings[key] },
  i18n: { localize: text => text, format: text => text },
  get journal() {
    const list = [...world.journals];
    list.get = id => list.find(entry => entry.id === id);
    return list;
  },
  get actors() {
    return world.actors;
  },
  get combat() {
    return world.combat;
  }
};
const { shellContext } = await import("../module/apps/gc/missions/console/context.mjs");
const { resetConsoleRegistry } = await import("../module/apps/gc/missions/console/registry.mjs");

const reset = change => {
  resetConsoleRegistry();
  Object.assign(world, { settings: {}, journals: [], actors: [], combat: null }, change);
};
const agent = (id, owned = true) => ({ id, type: "agent", hasPlayerOwner: owned, system: {} });

test("no mission in play: the missions come in planned order and the first Planned one is offered", () => {
  reset({
    journals: [
      journal("b", "Paper Moon", { state: "planned", order: 2 }),
      journal("a", "Glass Harbor", { state: "planned", order: 1 }),
      journal("f", "Old Ledger", { state: "filed", order: 0 })
    ]
  });
  const shell = shellContext({ now: Date.UTC(1962, 4, 4, 20) });
  assert.equal(shell.setting, "none");
  assert.equal(shell.record, null);
  assert.deepEqual(
    shell.missions.map(mission => mission.id),
    ["f", "a", "b"]
  );
  // Prep shows the first Planned mission until the GC opens another.
  assert.equal(shell.missionId, "a");
  assert.equal(shellContext({ missionId: "b" }).missionId, "b");
  assert.equal(shell.strip.inPlay, false);
  assert.equal(shell.fight, null);
});

test("a mission in play: Prep opens on it, the dice and requests are on the strip, and a fight takes the state", () => {
  const start = Date.UTC(1962, 4, 4, 18);
  reset({
    settings: {
      mission: { name: "Cold Lantern", state: "active", missionId: "cl", storyScenes: {}, team: ["a1"] },
      usagePeriods: { session: 7 },
      gcActionDice: { value: 5, session: "7", startedAt: start, startedOffset: 0 }
    },
    journals: [
      journal("cl", "Cold Lantern", { state: "active", order: 1 }),
      journal("pm", "Paper Moon", { state: "planned", order: 2 })
    ],
    actors: [agent("a1")]
  });
  const shell = shellContext({ now: start + 2 * HOUR });
  assert.equal(shell.setting, "active");
  assert.equal(shell.state, "active");
  assert.equal(shell.missionId, "cl");
  assert.equal(shell.strip.mission, "Cold Lantern");
  assert.equal(shell.session.newDay, false);
  assert.deepEqual(
    shell.strip.facts.map(fact => [fact.id, fact.value]),
    [["dice", "5"]]
  );
  // The next session day, the pool shown is last session's: the strip says how long ago that was.
  const later = shellContext({ now: start + 50 * HOUR });
  assert.equal(later.session.newDay, true);
  assert.equal(later.strip.facts[0].id, "session");
  // A running fight is its own state, keyed by the fight, and counts the NPCs still to roll.
  world.combat = {
    id: "fight1",
    started: true,
    round: 3,
    turns: [
      { initiative: null, actor: { type: "npc" }, hasPlayerOwner: false, isDefeated: false },
      { initiative: 12, actor: { type: "npc" }, hasPlayerOwner: false, isDefeated: false },
      { initiative: null, actor: { type: "agent" }, hasPlayerOwner: true, isDefeated: false }
    ]
  };
  const fighting = shellContext({ now: start + 2 * HOUR });
  assert.equal(fighting.state, "combat");
  assert.equal(fighting.key, "fight1");
  assert.deepEqual(fighting.fight, { started: true, npcUnrolled: 1 });
  assert.ok(fighting.strip.facts.some(fact => fact.id === "round" && fact.value === "3"));
});

test("an ended mission: standing still owed to a team member keeps Award standing ahead of Mark filed", () => {
  const ended = paid => ({
    name: "Cold Lantern",
    state: "ended",
    missionId: "cl",
    storyScenes: {},
    team: ["a1", "a2"],
    reportPosted: true,
    standingPaid: paid
  });
  reset({
    settings: { mission: ended({ a1: true }) },
    journals: [journal("cl", "Cold Lantern", { state: "ended", order: 1 })],
    actors: [agent("a1"), agent("a2")]
  });
  const stored = { view: "wrapup", state: "ended", key: shellContext().key };
  assert.equal(shellContext({ stored }).view, "wrapup");
  assert.equal(shellContext({ stored }).primary?.action, "awardStanding");
  world.settings.mission = ended({ a1: true, a2: true });
  assert.equal(shellContext({ stored }).primary?.action, "fileMission");
});
