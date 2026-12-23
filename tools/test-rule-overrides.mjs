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
  confirmPlayEdit,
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

test("the sheet wires the review to Done, to the chip and to Edit saves", () => {
  const sheet = readFileSync(new URL("../module/sheets/actor-sheet.mjs", import.meta.url), "utf8");
  const track = readFileSync(new URL("../templates/actor/agent-track.hbs", import.meta.url), "utf8");
  assert.match(
    sheet,
    /if \(this\._editMode && \(await this\.reviewRuleOverrides\(\)\) === "back"\) return this\.render\(\);/
  );
  assert.match(
    sheet,
    /trackEditSave\(this\.actor, submitData, \{ miscLabels \}\);\s+options = \{ \.\.\.options, spycraft2: \{ \.\.\.options\?\.spycraft2, editBatch: true \} \};/
  );
  assert.match(sheet, /confirmPlayEdit\(this\.actor, edited, value, \{\s*confirm: confirmRuleExceptions,/);
  assert.match(sheet, /submitData = onlyEditedField\(edited, value\);/);
  assert.equal(track.match(/data-action="reviewOverrides"/g)?.length, 2);
  assert.match(track, /\{\{#unless editMode\}\}\{\{#unless pendingOverrideCount\}\} hidden/);
});
