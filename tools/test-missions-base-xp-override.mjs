import test from "node:test";
import assert from "node:assert/strict";
import { missionBaseXP } from "../module/rules/gc/mission.mjs";
import { RECORD_KEYS, defaultMissionRecord } from "../module/apps/gc/missions/record.mjs";
import { copyReset } from "../module/apps/gc/missions/copies.mjs";
import { CHOICES_SETTING, rememberChoice, rememberedChoice } from "../module/apps/gc/missions/choices.mjs";

const mission = (change = {}) => ({
  objectives: [{ name: "Find the manifest", grade: 2, complete: true }],
  antagonists: [],
  dramaticScenes: 1,
  ...change
});

test("the GC's own base XP is the total, earned or planned, with the rules' breakdown kept", () => {
  const rules = missionBaseXP(mission());
  assert.equal(rules.setByGC, undefined);
  const own = missionBaseXP(mission({ baseXpOverride: 1200 }));
  assert.equal(own.total, 1200);
  assert.equal(own.setByGC, true);
  assert.equal(own.rulesTotal, rules.total);
  assert.deepEqual(own.rows, rules.rows);
  assert.equal(missionBaseXP(mission({ baseXpOverride: 1200 }), {}, { planned: true }).total, 1200);
  // Off the rules too: 0 is a figure, and an objective not done does not matter.
  assert.equal(missionBaseXP(mission({ baseXpOverride: 0 })).total, 0);
  assert.equal(missionBaseXP({ ...mission({ baseXpOverride: 50 }), objectives: [] }).total, 50);
  // Not a whole number of 0 or more: the rules' figure.
  for (const value of [null, -5, 1.5, "900", undefined])
    assert.equal(missionBaseXP(mission({ baseXpOverride: value })).total, rules.total, String(value));
});

test("the override is a plan key, null by default, and a copy keeps it", () => {
  assert.equal(RECORD_KEYS.baseXpOverride, "plan");
  assert.equal(defaultMissionRecord().baseXpOverride, null);
  const copy = copyReset({ ...defaultMissionRecord(), name: "Cold Lantern", baseXpOverride: 900 });
  assert.equal(copy.baseXpOverride, 900);
});

test("a remembered choice falls back without Foundry, and keeps plain values per dialog on this client", async () => {
  assert.equal(rememberedChoice("end", "fileNow", false), false);
  await rememberChoice("end", "fileNow", true); // no game: nothing happens, nothing throws
  const store = {};
  globalThis.game = {
    settings: {
      get: (system, key) => (key === CHOICES_SETTING ? (store[key] ?? {}) : undefined),
      set: async (system, key, value) => (store[key] = value)
    }
  };
  try {
    await rememberChoice("end", "fileNow", true);
    await rememberChoice("play", "kind", "objective");
    assert.equal(rememberedChoice("end", "fileNow", false), true);
    assert.equal(rememberedChoice("play", "kind", "npc"), "objective");
    assert.equal(rememberedChoice("end", "other", "x"), "x");
    await rememberChoice("end", "bad", { not: "plain" });
    await rememberChoice("end", "bad", Number.NaN);
    assert.equal(rememberedChoice("end", "toString", "own"), "own");
    assert.equal(rememberedChoice("end", "bad", 1), 1);
    await rememberChoice("end", "fileNow", undefined);
    assert.equal(rememberedChoice("end", "fileNow", false), false);
    assert.deepEqual(store[CHOICES_SETTING], { end: {}, play: { kind: "objective" } });
  } finally {
    delete globalThis.game;
  }
});
