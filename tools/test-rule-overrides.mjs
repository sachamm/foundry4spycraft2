/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { guardProtectedFlagsUpdate } from "../module/exceptions.mjs";
import { Refusal } from "../module/error-notices.mjs";
import { isFieldRuleValid, isTrackedFieldRuleValid, trackedExceptionField } from "../module/rules/exception-fields.mjs";
import {
  clearSettledOverrides,
  confirmDiscreteEdit,
  confirmPlayEdit,
  gearTermItems,
  isPickAllowanceField,
  pickAllowanceItems,
  logConfirmedEdit,
  onlyEditedField,
  pendingOverrides,
  playEditOverride,
  reviewPendingOverrides,
  trackEditSave
} from "../module/sheets/rule-overrides.mjs";

const PLAYER = { id: "u1", name: "Pat", isGM: false };
const OTHER = { id: "u2", name: "Robin", isGM: false };
const GC = { id: "gm", name: "Control", isGM: true };
const KEY = "system%2Eabilities%2Estr%2Ebase";
const COSTS = { 8: 0, 9: 1, 10: 2, 11: 3, 12: 4, 13: 5, 14: 6, 15: 8, 16: 10, 17: 13, 18: 16 };

function useWorld(user, muted = []) {
  globalThis.game = {
    user,
    settings: { get: (_ns, key) => !muted.includes(key) }
  };
}

/** A minimal agent whose `update` runs the real update guard, then applies the write the way Foundry merges one. */
function makeAgent({ str = 8 } = {}) {
  const actor = {
    id: "a1",
    uuid: "Actor.a1",
    name: "Test Agent",
    isOwner: true,
    flags: { spycraft2: {} },
    system: {
      abilities: { str: { base: str, misc: 0, miscGrantedValue: null }, dex: { base: 8, misc: 0 } },
      vitality: { value: 6, max: 10 },
      wounds: { value: 12, max: 12 },
      actionDice: { value: 3 },
      xp: 0,
      misc: { defense: 0 }
    },
    writes: []
  };
  actor._source = actor;
  Object.defineProperty(actor.system, "pointBuy", {
    get: () => ({
      remaining: 36 - Object.values(actor.system.abilities).reduce((sum, a) => sum + (COSTS[a.base] ?? 0), 0)
    })
  });
  const apply = (target, data) => {
    for (const [rawKey, value] of Object.entries(data)) {
      const keys = rawKey.split(".");
      let at = target;
      for (const key of keys.slice(0, -1)) at = at[key] ??= {};
      const leaf = keys.at(-1);
      if (leaf.startsWith("-=")) delete at[leaf.slice(2)];
      else if (
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        !("fieldPath" in value || "after" in value)
      )
        apply((at[leaf] ??= {}), value);
      else at[leaf] = value;
    }
  };
  actor.update = async (data, options = {}) => {
    const changed = structuredClone(data);
    guardProtectedFlagsUpdate(actor, changed, options, globalThis.game.user, {
      scope: "actor",
      resolvedActor: actor,
      isFieldRuleValid
    });
    actor.writes.push({ changed, options });
    apply(actor, changed);
    return actor;
  };
  return actor;
}

async function editSave(actor, data) {
  const added = trackEditSave(actor, data);
  await actor.update(data, { spycraft2: { editBatch: true } });
  return added;
}

const logRows = actor => Object.values(actor.flags.spycraft2.exceptionLog ?? {});
const baselines = actor => actor.flags.spycraft2.pendingExceptionBaseline ?? {};
const never = async () => assert.fail("the review opened with nothing to review");

test("followed fields name their category, and other fields are left alone", () => {
  assert.equal(trackedExceptionField("system.abilities.str.base").category, "creation");
  assert.equal(trackedExceptionField("system.abilities.cha.misc").category, "override");
  assert.equal(
    trackedExceptionField("system.misc.defense", { miscLabels: { defense: "Defense" } }).label,
    "Defense Misc modifier"
  );
  assert.equal(trackedExceptionField("system.actionDice.value").category, "dice");
  assert.equal(trackedExceptionField("system.xp").category, "xp");
  assert.equal(trackedExceptionField("system.wounds.value").category, "override");
  for (const path of [
    "name",
    "system.codename",
    "system.abilities.str.value",
    "system.misc.__proto__",
    "system.progression"
  ])
    assert.equal(trackedExceptionField(path), null, path);
});

test("a value is judged against the range, the point-buy budget, the GC's grant and the pool maximum", () => {
  const actor = makeAgent({ str: 14 });
  assert.equal(isTrackedFieldRuleValid(actor, "system.abilities.str.base", 18), true);
  assert.equal(isTrackedFieldRuleValid(actor, "system.abilities.str.base", 19), false);
  assert.equal(isTrackedFieldRuleValid(actor, "system.abilities.str.base", 7), false);
  // Two scores of 18 cost 32 of 36; a third no longer fits.
  actor.system.abilities.dex.base = 18;
  actor.system.abilities.str.base = 18;
  actor.system.abilities.con = { base: 8, misc: 0 };
  assert.equal(isTrackedFieldRuleValid(actor, "system.abilities.con.base", 12), true);
  assert.equal(isTrackedFieldRuleValid(actor, "system.abilities.con.base", 14), false);
  assert.equal(isTrackedFieldRuleValid(actor, "system.abilities.str.misc", 0), true);
  assert.equal(isTrackedFieldRuleValid(actor, "system.abilities.str.misc", 2), false);
  actor.system.abilities.str.miscGrantedValue = 2;
  assert.equal(isTrackedFieldRuleValid(actor, "system.abilities.str.misc", 2), true);
  assert.equal(isTrackedFieldRuleValid(actor, "system.misc.defense", 1), false);
  assert.equal(isTrackedFieldRuleValid(actor, "system.vitality.value", 10), true);
  assert.equal(isTrackedFieldRuleValid(actor, "system.vitality.value", 11), false);
  assert.equal(isTrackedFieldRuleValid(actor, "system.codename", "anything"), true);
});

test("an Edit save records where a followed field started, once, in the shape the save arrived in", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  const nested = { system: { abilities: { str: { base: 19 }, dex: { base: 8 } }, codename: "Velvet" } };
  assert.equal(trackEditSave(actor, nested), 1);
  assert.equal(nested["flags.spycraft2.pendingExceptionBaseline." + KEY].baselineValue, 8);
  const withFlags = { flags: { spycraft2: { note: 1 } }, "system.abilities.str.base": 19 };
  trackEditSave(actor, withFlags);
  assert.equal(withFlags.flags.spycraft2.pendingExceptionBaseline[KEY].fieldPath, "system.abilities.str.base");

  await actor.update(nested, { spycraft2: { editBatch: true } });
  assert.deepEqual(
    { ...baselines(actor)[KEY], at: 0 },
    {
      fieldPath: "system.abilities.str.base",
      category: "creation",
      label: "STR base score",
      reason: "Starting attributes run from 8 to 18 and must fit the point-buy budget.",
      baselineValue: 8,
      userId: "u1",
      userName: "Pat",
      role: "Owner",
      at: 0
    }
  );
  // A later save keeps the first starting value rather than recording the override as the new start.
  assert.equal(await editSave(actor, { system: { abilities: { str: { base: 20 } } } }), 0);
  assert.equal(baselines(actor)[KEY].baselineValue, 8);
  assert.deepEqual(
    pendingOverrides(actor).map(row => [row.label, row.baselineValue, row.current]),
    [["STR base score", 8, 20]]
  );
});

test("a player cannot claim the GC's role or a kinder starting value on a record", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  const data = { system: { abilities: { str: { base: 19 } } } };
  trackEditSave(actor, data);
  Object.assign(data["flags.spycraft2.pendingExceptionBaseline." + KEY], {
    role: "GC",
    baselineValue: 19,
    userId: "gm"
  });
  await actor.update(data, { spycraft2: { editBatch: true } });
  assert.equal(baselines(actor)[KEY].role, "Owner");
  assert.equal(baselines(actor)[KEY].baselineValue, 8);
  assert.equal(baselines(actor)[KEY].userId, "u1");
});

test("Done with a legal build reviews nothing and clears its records without a log entry", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 14 } } } });
  assert.equal(Object.keys(baselines(actor)).length, 1);
  assert.equal(pendingOverrides(actor).length, 0);
  assert.equal(await reviewPendingOverrides(actor, { confirm: never }), "none");
  assert.deepEqual(baselines(actor), {});
  assert.deepEqual(logRows(actor), []);
});

test("returning a field to where it started clears its record on that save", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
  await editSave(actor, { system: { abilities: { str: { base: 8 } } } });
  assert.deepEqual(baselines(actor), {});
});

test("every changed attribute of an overspent build is reviewed until the budget fits", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  actor.system.abilities.con = { base: 8, misc: 0 };
  await editSave(actor, { system: { abilities: { str: { base: 18 } } } });
  await editSave(actor, { system: { abilities: { dex: { base: 18 } } } });
  assert.equal(pendingOverrides(actor).length, 0);
  await editSave(actor, { system: { abilities: { con: { base: 16 } } } });
  assert.deepEqual(
    pendingOverrides(actor)
      .map(row => row.fieldPath)
      .sort(),
    ["system.abilities.con.base", "system.abilities.dex.base", "system.abilities.str.base"]
  );
  await editSave(actor, { system: { abilities: { con: { base: 12 } } } });
  assert.equal(pendingOverrides(actor).length, 0);
});

test("Proceed logs each override against its starting value and clears the records, for player and GC", async () => {
  for (const user of [PLAYER, GC]) {
    useWorld(user);
    const actor = makeAgent();
    await editSave(actor, { system: { abilities: { str: { base: 19 } }, xp: 250 } });
    let shown = null;
    const outcome = await reviewPendingOverrides(actor, {
      confirm: async request => {
        shown = request;
        return { decision: "proceed" };
      }
    });
    assert.equal(outcome, "proceed");
    assert.equal(shown.mode, "editBatch");
    assert.deepEqual(shown.items.map(item => [item.label, item.before, item.after]).sort(), [
      ["Experience points", 0, 250],
      ["STR base score", 8, 19]
    ]);
    assert.deepEqual(baselines(actor), {});
    assert.deepEqual(
      logRows(actor)
        .map(row => [row.category, row.before, row.after, row.role, row.userName, row.actorUuid])
        .sort(),
      [
        ["creation", 8, 19, user.isGM ? "GC" : "Owner", user.name, "Actor.a1"],
        ["xp", 0, 250, user.isGM ? "GC" : "Owner", user.name, "Actor.a1"]
      ]
    );
    assert.equal(actor.system.abilities.str.base, 19);
  }
});

test("a category the GC has muted is still reviewed, and Proceed clears it without a log entry", async () => {
  useWorld(PLAYER, ["exceptionLogXp"]);
  const actor = makeAgent();
  await editSave(actor, { system: { xp: 250 } });
  let asked = 0;
  await reviewPendingOverrides(actor, {
    confirm: async () => {
      asked += 1;
      return { decision: "proceed" };
    }
  });
  assert.equal(asked, 1);
  assert.deepEqual(baselines(actor), {});
  assert.deepEqual(logRows(actor), []);
  assert.equal(actor.system.xp, 250);
});

test("Revert puts each field back where it started and logs nothing", async () => {
  for (const user of [PLAYER, GC]) {
    useWorld(user);
    const actor = makeAgent();
    await editSave(actor, { system: { abilities: { str: { base: 19 } }, actionDice: { value: 9 } } });
    assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "revert" }) }), "revert");
    assert.equal(actor.system.abilities.str.base, 8);
    assert.equal(actor.system.actionDice.value, 3);
    assert.deepEqual(baselines(actor), {});
    assert.deepEqual(logRows(actor), []);
  }
});

test("the GC can revert a player's override without it being logged as the GC's own", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
  useWorld(GC);
  await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "revert" }) });
  assert.equal(actor.system.abilities.str.base, 8);
  assert.deepEqual(baselines(actor), {});
  assert.deepEqual(logRows(actor), []);
});

test("Back to Edit, or closing the dialog, leaves the values and their records as they were", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
  for (const decision of ["back", "cancel"])
    assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision }) }), "back");
  assert.equal(actor.system.abilities.str.base, 19);
  assert.equal(baselines(actor)[KEY].baselineValue, 8);
  assert.deepEqual(logRows(actor), []);
});

test("a record settled while the dialog was open is not logged on Proceed", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
  const outcome = await reviewPendingOverrides(actor, {
    confirm: async () => {
      await editSave(actor, { system: { abilities: { str: { base: 8 } } } });
      return { decision: "proceed" };
    }
  });
  assert.equal(outcome, "proceed");
  assert.deepEqual(logRows(actor), []);
});

for (const decision of ["proceed", "revert"])
  test(`a field changed while the dialog was open is shown again before ${decision} acts on it`, async () => {
    useWorld(PLAYER);
    const actor = makeAgent();
    await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
    const seen = [];
    const outcome = await reviewPendingOverrides(actor, {
      confirm: async ({ items }) => {
        seen.push(items.map(item => item.after));
        if (seen.length === 1) await editSave(actor, { system: { abilities: { str: { base: 20 } } } });
        return { decision: seen.length === 1 ? decision : "back" };
      }
    });
    assert.deepEqual(seen, [[19], [20]]);
    assert.equal(outcome, "back");
    assert.equal(actor.system.abilities.str.base, 20);
    assert.equal(baselines(actor)[KEY].baselineValue, 8);
    assert.deepEqual(logRows(actor), []);
  });

test("a record replaced for the same field while the dialog was open is not acted on unseen", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
  const first = baselines(actor)[KEY].at;
  let calls = 0;
  const outcome = await reviewPendingOverrides(actor, {
    confirm: async () => {
      calls += 1;
      if (calls > 1) return { decision: "back" };
      await editSave(actor, { system: { abilities: { str: { base: 8 } } } });
      await new Promise(resolve => setTimeout(resolve, 5));
      await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
      return { decision: "proceed" };
    }
  });
  assert.notEqual(baselines(actor)[KEY].at, first);
  assert.equal(calls, 2);
  assert.equal(outcome, "back");
  assert.deepEqual(logRows(actor), []);
});

test("an observer is never shown the review and nothing is written for them", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
  useWorld(OTHER);
  actor.isOwner = false;
  const before = actor.writes.length;
  assert.equal(await reviewPendingOverrides(actor, { confirm: never }), "none");
  assert.equal(actor.writes.length, before);
});

test("a second player's Edit save logs the first player's override under the first player's name", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
  useWorld(OTHER);
  await editSave(actor, { system: { abilities: { str: { base: 20 } } } });
  assert.deepEqual(
    logRows(actor).map(row => [row.before, row.after, row.userName]),
    [[8, 19, "Pat"]]
  );
  assert.equal(baselines(actor)[KEY].baselineValue, 19);
  assert.equal(baselines(actor)[KEY].userName, "Robin");
});

test("a player cannot drop the record of a standing override without confirming or reverting it", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { abilities: { str: { base: 19 } } } });
  await assert.rejects(
    actor.update({ [`flags.spycraft2.pendingExceptionBaseline.-=${KEY}`]: null }),
    error => error instanceof Refusal
  );
  assert.equal(await clearSettledOverrides(actor), 0);
  assert.equal(baselines(actor)[KEY].baselineValue, 8);
});

test("in Play, only a pool typed above its maximum asks first, and the confirmed edit is logged with the save", () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  assert.equal(playEditOverride(actor, "system.vitality.value", 10), null);
  assert.equal(playEditOverride(actor, "system.vitality.value", 6), null);
  assert.equal(playEditOverride(actor, "system.wounds.value", -3), null);
  assert.equal(playEditOverride(actor, "system.xp", 9999), null);
  const item = playEditOverride(actor, "system.vitality.value", 14);
  assert.deepEqual([item.category, item.label, item.before, item.after], ["override", "Current vitality", 6, 14]);
  const data = { system: { vitality: { value: 14 } } };
  assert.equal(logConfirmedEdit(actor, data, item), true);
  const [row] = Object.entries(data)
    .filter(([key]) => key.startsWith("flags.spycraft2.exceptionLog."))
    .map(([, value]) => value);
  assert.deepEqual([row.before, row.after, row.role, row.actorUuid], [6, 14, "Owner", "Actor.a1"]);
  useWorld(PLAYER, ["exceptionLogOverride"]);
  const muted = { system: { vitality: { value: 14 } } };
  assert.equal(logConfirmedEdit(actor, muted, item), false);
  assert.deepEqual(Object.keys(muted), ["system"]);
});

test("Back to Edit keeps the records of in-budget attributes, so a later overspend reviews them all", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  actor.system.abilities.con = { base: 8, misc: 0 };
  await editSave(actor, { system: { abilities: { str: { base: 18 }, dex: { base: 18 } }, xp: 500 } });
  assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "back" }) }), "back");
  assert.equal(Object.keys(baselines(actor)).length, 3);
  await editSave(actor, { system: { abilities: { con: { base: 16 } } } });
  let labels = [];
  const outcome = await reviewPendingOverrides(actor, {
    confirm: async ({ items }) => {
      labels = items.map(item => item.label);
      return { decision: "revert" };
    }
  });
  assert.equal(outcome, "revert");
  assert.equal(labels.length, 4);
  for (const key of ["str", "dex", "con"]) assert.equal(actor.system.abilities[key].base, 8);
  assert.deepEqual(baselines(actor), {});
  assert.deepEqual(logRows(actor), []);
});

test("a Play prompt answered after the pool moved asks again with the new starting value", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  const path = "system.vitality.value";
  const start = actor.system.vitality.value;
  const over = actor.system.vitality.max + 3;
  const seen = [];
  const answer = await confirmPlayEdit(actor, path, over, {
    confirm: async ({ items, mode }) => {
      assert.equal(mode, "discrete");
      seen.push(items[0].before);
      if (seen.length === 1) await actor.update({ [path]: start - 4 });
      return { decision: "proceed" };
    }
  });
  assert.deepEqual(seen, [start, start - 4]);
  assert.equal(answer.proceed, true);
  assert.equal(answer.item.before, start - 4);
  assert.equal(answer.item.after, over);
  const cancelled = await confirmPlayEdit(actor, path, over, { confirm: async () => ({ decision: "cancel" }) });
  assert.deepEqual(cancelled, { proceed: false, item: null });
  let asked = 0;
  const legal = await confirmPlayEdit(actor, path, actor.system.vitality.max, { confirm: async () => (asked += 1) });
  assert.deepEqual(legal, { proceed: true, item: null });
  assert.equal(asked, 0);
  assert.deepEqual(onlyEditedField(path, over), { system: { vitality: { value: over } } });
});

// Done and the chip are run against the sheet's own actions in tools/test-sheets.mjs; the submit path is read here.
test("the sheet wires the review to Edit saves and Play edits, and the chip to its action", () => {
  const sheet = readFileSync(new URL("../module/sheets/actor-sheet.mjs", import.meta.url), "utf8");
  const track = readFileSync(new URL("../templates/actor/agent-track.hbs", import.meta.url), "utf8");
  assert.match(
    sheet,
    /if \(this\._editMode && \(await this\.reviewRuleOverrides\(\)\) === "back"\) return this\.render\(\);/
  );
  assert.match(
    sheet,
    /if \(editing\) \{[^}]*options = \{ \.\.\.options, spycraft2: \{ \.\.\.options\?\.spycraft2, editBatch: true \} \};/
  );
  // The start values are noted inside the save, after the career list is merged, so a queued save sees the last one.
  assert.match(
    sheet,
    /submitData\["system\.progression"\] = mergeCareerForm\([^;]+;\s+(?:\/\/[^\n]*\s+)*if \(editing\) trackEditSave\(this\.actor, submitData, \{ miscLabels \}\);\s+return super\._processSubmitData/
  );
  assert.match(sheet, /if \(isPickAllowanceField\(edited\)\) \{/);
  assert.match(
    sheet,
    /pickAllowanceItems\(this\.actor\.system\.gearPicks, afterSave\(only\)\.gearPicks, CONFIG\.SPYCRAFT\.gearPicks\)/
  );
  assert.match(sheet, /confirmPlayEdit\(this\.actor, edited, value, \{\s*confirm: confirmRuleExceptions,/);
  assert.match(sheet, /submitData = onlyEditedField\(edited, value\);/);
  assert.equal(track.match(/data-action="reviewOverrides"/g)?.length, 2);
  assert.match(track, /\{\{#unless editMode\}\}\{\{#unless pendingOverrideCount\}\} hidden/);
});

/* ---- Level-1 skill points, a missing start value, and who a confirmed override belongs to ---- */

const SKILL = "system.progression.0.skills.bluff";
const SKILL_KEY = "system%2Eprogression%2E0%2Eskills%2Ebluff";

/** An agent with a level-1 budget of `budget` skill points; `findings` stands in for the engine's rank findings. */
function makeSkilledAgent({ budget = 8, skills = { bluff: 2 }, findings = [] } = {}) {
  const actor = makeAgent();
  actor.system.progression = [
    { classId: "c1", skills: { ...skills } },
    { classId: "c1", skills: { bluff: 1 } }
  ];
  actor.system.skillPurchaseIssues = findings;
  Object.defineProperty(actor.system, "skillPoints", {
    get: () => [
      {
        remaining:
          budget - Object.values(actor.system.progression[0].skills).reduce((sum, n) => sum + (Number(n) || 0), 0)
      }
    ]
  });
  return actor;
}
const careerWith = (actor, skills) => ({
  "system.progression": [{ ...actor.system.progression[0], skills }, ...actor.system.progression.slice(1)]
});

test("level-1 skill points are followed one skill at a time; later levels are not", () => {
  assert.equal(trackedExceptionField(SKILL).category, "creation");
  assert.equal(trackedExceptionField("system.progression.1.skills.bluff"), null);
  assert.equal(trackedExceptionField("system.progression.0.skills.__proto__"), null);
  const actor = makeSkilledAgent({ budget: 4 });
  assert.equal(isTrackedFieldRuleValid(actor, SKILL, 4), true);
  assert.equal(isTrackedFieldRuleValid(actor, SKILL, 5), false, "over the level's budget");
  assert.equal(isTrackedFieldRuleValid(actor, SKILL, -1), false);
  assert.equal(isTrackedFieldRuleValid(actor, SKILL, 1.5), false);
  assert.equal(isTrackedFieldRuleValid(actor, SKILL, undefined), true, "nothing spent is 0 points");
  const capped = makeSkilledAgent({ findings: [{ code: "rank-limit", level: 1, skill: "bluff" }] });
  assert.equal(isTrackedFieldRuleValid(capped, SKILL, 2), false, "the engine's rank finding stands");
  assert.equal(isTrackedFieldRuleValid(capped, SKILL, 0), true);
  assert.equal(isTrackedFieldRuleValid(capped, "system.progression.0.skills.sneak", 2), true);
});

test("an Edit save of the career notes each level-1 skill it changes, and later career saves go through", async () => {
  useWorld(PLAYER);
  const actor = makeSkilledAgent({ budget: 4 });
  // Level 2 changes too: only level 1 is followed.
  const first = careerWith(actor, { bluff: 5, sneak: 1 });
  first["system.progression"][1] = { classId: "c1", skills: { bluff: 3 } };
  assert.equal(await editSave(actor, first), 2);
  assert.equal(baselines(actor)[SKILL_KEY].baselineValue, 2);
  assert.equal(baselines(actor)[SKILL_KEY].userName, "Pat");
  assert.equal(baselines(actor)["system%2Eprogression%2E0%2Eskills%2Esneak"].baselineValue, 0);
  // The whole list is written again: the guard reads the followed value from its place in it.
  assert.equal(await editSave(actor, careerWith(actor, { bluff: 6, sneak: 1 })), 0);
  assert.equal(baselines(actor)[SKILL_KEY].baselineValue, 2);
  assert.deepEqual(
    pendingOverrides(actor)
      .map(row => [row.fieldPath, row.baselineValue, row.current])
      .sort(),
    [
      ["system.progression.0.skills.sneak", 0, 1],
      [SKILL, 2, 6]
    ].sort()
  );
  // Taking a skill back to nothing removes it from the list, which is where it started.
  await editSave(actor, careerWith(actor, { bluff: 6 }));
  assert.equal(baselines(actor)["system%2Eprogression%2E0%2Eskills%2Esneak"], undefined);
});

test("Revert puts level-1 skill points back inside the career, and Proceed logs them", async () => {
  for (const user of [PLAYER, GC]) {
    useWorld(user);
    const actor = makeSkilledAgent({ budget: 4 });
    await editSave(actor, careerWith(actor, { bluff: 5, sneak: 2 }));
    assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "revert" }) }), "revert");
    assert.deepEqual(actor.system.progression[0].skills, { bluff: 2 });
    assert.deepEqual(actor.system.progression[1].skills, { bluff: 1 }, "other levels are left as they were");
    assert.deepEqual(baselines(actor), {});
    assert.deepEqual(logRows(actor), []);
  }
  useWorld(PLAYER);
  const actor = makeSkilledAgent({ budget: 4 });
  await editSave(actor, careerWith(actor, { bluff: 5 }));
  assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "proceed" }) }), "proceed");
  assert.deepEqual(
    logRows(actor).map(row => [row.category, row.before, row.after, row.userName, row.role]),
    [["creation", 2, 5, "Pat", "Owner"]]
  );
  assert.deepEqual(baselines(actor), {});
  assert.equal(actor.system.progression[0].skills.bluff, 5);
});

test("a followed field with nothing stored yet starts from 0 and reverts to it", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  delete actor.system.misc.defense;
  await editSave(actor, { system: { misc: { defense: 3 } } });
  const key = "system%2Emisc%2Edefense";
  assert.equal(baselines(actor)[key].baselineValue, 0);
  assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "revert" }) }), "revert");
  assert.equal(actor.system.misc.defense, 0);
  assert.deepEqual(baselines(actor), {});
  // A record written before the start was always stored has none: it still goes back to 0.
  await editSave(actor, { system: { misc: { defense: 4 } } });
  delete actor.flags.spycraft2.pendingExceptionBaseline[key].baselineValue;
  assert.equal(pendingOverrides(actor).length, 1);
  await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "revert" }) });
  assert.equal(actor.system.misc.defense, 0);
  assert.deepEqual(baselines(actor), {});
});

test("an override someone else confirms stays its author's in the log, with who confirmed it", async () => {
  for (const [confirmer, note] of [
    [GC, "Confirmed by Control (GC)."],
    [OTHER, "Confirmed by Robin."]
  ]) {
    useWorld(PLAYER);
    const actor = makeAgent();
    await editSave(actor, { system: { abilities: { str: { base: 19 } }, xp: 500 } });
    useWorld(confirmer);
    assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "proceed" }) }), "proceed");
    const rows = logRows(actor);
    assert.deepEqual(
      rows.map(row => [row.before, row.after]).sort(),
      [
        [0, 500],
        [8, 19]
      ].sort()
    );
    for (const row of rows) {
      assert.deepEqual([row.userId, row.userName, row.role], ["u1", "Pat", "Owner"], confirmer.name);
      assert.ok(row.reason.endsWith(note), row.reason);
    }
    assert.deepEqual(baselines(actor), {});
    assert.equal(actor.system.xp, 500);
  }
  // The GC's own override is the GC's.
  useWorld(GC);
  const own = makeAgent();
  await editSave(own, { system: { xp: 500 } });
  await reviewPendingOverrides(own, { confirm: async () => ({ decision: "proceed" }) });
  assert.deepEqual(
    logRows(own).map(row => [row.userName, row.role, /Confirmed by/.test(row.reason)]),
    [["Control", "GC", false]]
  );
});

test("a player cannot write a log entry in another player's name", async () => {
  useWorld(OTHER);
  const actor = makeAgent();
  await actor.update({
    "flags.spycraft2.exceptionLog.forged": {
      category: "xp",
      label: "Experience points",
      before: 0,
      after: 900,
      reason: "",
      userId: "u1",
      userName: "Pat",
      role: "GC"
    }
  });
  assert.deepEqual(
    logRows(actor).map(row => [row.userId, row.userName, row.role]),
    [["u2", "Robin", "Owner"]]
  );
});

test("another owner's Revert puts the value back for good and notes what it undid under its author", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { xp: 500, abilities: { str: { base: 19 } } } });
  useWorld(OTHER);
  assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "revert" }) }), "revert");
  assert.equal(actor.system.xp, 0);
  assert.equal(actor.system.abilities.str.base, 8);
  assert.deepEqual(baselines(actor), {}, "no record is left that a second Revert could turn around");
  assert.deepEqual(
    logRows(actor)
      .map(row => [row.before, row.after, row.userName, /Put back to the standard value by Robin\./.test(row.reason)])
      .sort(),
    [
      [0, 500, "Pat", true],
      [8, 19, "Pat", true]
    ].sort()
  );
  assert.equal(await reviewPendingOverrides(actor, { confirm: never }), "none");
});

test("putting one value back reviews the changes it leaves over a shared budget before the review ends", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  actor.system.abilities.con = { base: 18, misc: 0 };
  await editSave(actor, { system: { abilities: { str: { base: 18 } } } });
  // An out-of-range score costs nothing, so with CON at 19 the two 18s fit the budget and only CON is reviewed.
  await editSave(actor, { system: { abilities: { dex: { base: 18 }, con: { base: 19 } } } });
  const shown = [];
  const outcome = await reviewPendingOverrides(actor, {
    confirm: async ({ items }) => {
      shown.push(items.map(item => item.label).sort());
      return { decision: shown.length === 1 ? "revert" : "back" };
    }
  });
  assert.deepEqual(shown, [["CON base score"], ["DEX base score", "STR base score"]]);
  assert.equal(outcome, "back", "Done does not leave Edit with the build over budget");
  assert.equal(actor.system.abilities.con.base, 18);
  assert.equal(Object.keys(baselines(actor)).length, 2);
});

test("two saves of one field in a row send one start value, and the second is not refused", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  // The sheet notes the start inside each save, so the second save sees the record the first one left.
  await editSave(actor, { system: { xp: 100 } });
  assert.equal(await editSave(actor, { system: { xp: 200 } }), 0);
  assert.equal(actor.system.xp, 200);
  assert.equal(baselines(actor)["system%2Exp"].baselineValue, 0);
  // Noted before the first save landed, as the sheet once did, the second save carries a second start and is refused.
  const other = makeAgent();
  const first = { system: { xp: 100 } },
    second = { system: { xp: 200 } };
  trackEditSave(other, first);
  trackEditSave(other, second);
  await other.update(first, { spycraft2: { editBatch: true } });
  await assert.rejects(other.update(second, { spycraft2: { editBatch: true } }), error => error instanceof Refusal);
});

test("a pick allowance asks only when it leaves a pool short, or shorter, of the picks its gear has used", () => {
  for (const path of ["system.gearPickLosses.W", "system.gearRestrictionLosses.E"])
    assert.equal(isPickAllowanceField(path), true, path);
  for (const path of ["system.gearPickLosses", "system.misc.gearW", "system.gearPickLosses.W.x", undefined])
    assert.equal(isPickAllowanceField(path), false, String(path));
  const labels = { W: "Weapons", E: "Electronics" };
  const before = { W: { remaining: 1 }, E: { remaining: -1 }, G: { remaining: 0 } };
  assert.deepEqual(pickAllowanceItems(before, { W: { remaining: 0 }, E: { remaining: -1 }, G: { remaining: 0 } }), []);
  assert.deepEqual(pickAllowanceItems(before, { W: { remaining: 2 }, E: { remaining: 0 } }, labels), []);
  const rows = pickAllowanceItems(before, { W: { remaining: -1 }, E: { remaining: -3 }, G: { remaining: 0 } }, labels);
  assert.deepEqual(
    rows.map(row => [row.category, row.label, row.before, row.after]),
    [
      ["gear", "Weapons picks short", 0, 1],
      ["gear", "Electronics picks short", 1, 3]
    ]
  );
  assert.ok(rows.every(row => row.reason));
});

test("an edit that asks first is judged again once answered, and asked again if the answer no longer fits", async () => {
  const actor = makeAgent();
  const row = (before, after) => ({ category: "gear", label: "Weapons picks short", before, after, reason: "r" });
  // Nothing to ask.
  assert.deepEqual(await confirmDiscreteEdit(actor, () => [], { confirm: never }), {
    proceed: true,
    items: [],
    asked: false
  });
  // Cancel writes nothing.
  assert.deepEqual(
    await confirmDiscreteEdit(actor, () => [row(0, 1)], { confirm: async () => ({ decision: "cancel" }) }),
    { proceed: false, items: [], asked: true }
  );
  // The pool moved while the dialog was open: the new figures are shown before anything is written.
  const verdicts = [[row(0, 1)], [row(0, 2)], [row(0, 2)]];
  const shown = [];
  const answer = await confirmDiscreteEdit(actor, () => verdicts.shift(), {
    confirm: async ({ items, mode }) => {
      shown.push([mode, items[0].after]);
      return { decision: "proceed" };
    }
  });
  assert.deepEqual(shown, [
    ["discrete", 1],
    ["discrete", 2]
  ]);
  assert.deepEqual(answer, { proceed: true, items: [row(0, 2)], asked: true });
  // The edit became legal while the dialog was open: it goes through with nothing to log, and the caller is told a
  // question stood meanwhile, so it writes the edited box alone and not the older form.
  const settled = [[row(0, 1)], []];
  assert.deepEqual(
    await confirmDiscreteEdit(actor, () => settled.shift(), { confirm: async () => ({ decision: "proceed" }) }),
    { proceed: true, items: [], asked: true }
  );
});

test("a co-owner confirms their own override beside another owner's with the same figures", async () => {
  useWorld(PLAYER);
  const actor = makeAgent();
  await editSave(actor, { system: { misc: { defense: 2 } } });
  useWorld(OTHER);
  await editSave(actor, { system: { abilities: { str: { misc: 2 } } } });
  assert.equal(await reviewPendingOverrides(actor, { confirm: async () => ({ decision: "proceed" }) }), "proceed");
  assert.deepEqual(baselines(actor), {});
  // Each override has its own entry, under its own author.
  assert.deepEqual(
    logRows(actor)
      .map(row => [row.userName, row.before, row.after])
      .sort(),
    [
      ["Pat", 0, 2],
      ["Robin", 0, 2]
    ]
  );
});

test("a hand edit to the terms of mission gear is reviewed; other edits and personal gear are not", () => {
  const agent = { type: "agent", name: "Agent" };
  const issued = { name: "Field kit", type: "gear", parent: agent, system: { caliber: 2, pick: "G", pickCount: 1 } };
  assert.deepEqual(gearTermItems(issued, { name: "Kit", "system.weight": 3 }), []);
  assert.deepEqual(gearTermItems(issued, { "system.caliber": 2, "system.pick": "G", "system.pickCount": 1 }), []);
  const [row] = gearTermItems(issued, { "system.caliber": 1 });
  assert.equal(row.category, "gear");
  assert.equal(row.before, "II");
  assert.equal(row.after, "I");
  assert.deepEqual([row.field, row.value], ["system.caliber", 1]);
  assert.match(row.label, /Field kit: Caliber/);
  // A nested save reads the same, and each changed term gets its own row.
  assert.equal(gearTermItems(issued, { system: { caliber: 3, pick: "", pickCount: 2 } }).length, 3);
  // A personal possession has no pick: its terms are bound by its approval, not reviewed here.
  const personal = { name: "Watch", type: "gear", parent: agent, system: { caliber: 1, pick: "" } };
  assert.deepEqual(gearTermItems(personal, { "system.caliber": 4 }), []);
  // Turning it into mission gear by hand is a term edit.
  assert.equal(gearTermItems(personal, { "system.pick": "G" }).length, 1);
  // Items outside an agent (the world list, a compendium, an NPC) and other item types are left alone.
  assert.deepEqual(gearTermItems({ ...issued, parent: null }, { "system.caliber": 1 }), []);
  assert.deepEqual(gearTermItems({ ...issued, parent: { type: "npc" } }, { "system.caliber": 1 }), []);
  assert.deepEqual(gearTermItems({ ...issued, type: "feat" }, { "system.caliber": 1 }), []);
});

test("the item sheet asks before it writes a gear-term edit, and logs only after the write", () => {
  const src = readFileSync(new URL("../module/sheets/item-sheet.mjs", import.meta.url), "utf8");
  const body = src.slice(src.indexOf("async _processSubmitData("), src.indexOf("static #onAddBonus"));
  assert.match(body, /gearTermItems\(this\.item, submitData\)/);
  assert.match(body, /decision !== "proceed"[\s\S]*?this\.render\(\);\s*return;/);
  assert.ok(body.indexOf("confirmRuleExceptions(") < body.indexOf("super._processSubmitData("));
  assert.ok(body.indexOf("super._processSubmitData(") < body.indexOf("buildExceptionCommitPatch("));
  // Once asked, only the reviewed terms are written, not the form as it was read before the question.
  assert.match(body, /asked \? Object\.fromEntries\(items\.map\(row => \[row\.field, row\.value\]\)\) : submitData/);
});
