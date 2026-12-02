import test from "node:test";
import assert from "node:assert/strict";
import { deletionPatch, recordReplacementPatch, replacementEntry } from "../module/rules/record-patch.mjs";
import { resourceCounterRestorePatch } from "../module/rules/limited-uses.mjs";

test("record deletion and counter refunds preserve their paths under both update backends", () => {
  const previous = globalThis.foundry;
  const gone = Object.freeze({ delete: true });
  const cases = [
    () => deletionPatch("flags.spycraft2.pending"),
    () => recordReplacementPatch("flags.spycraft2.review", undefined),
    () => resourceCounterRestorePatch("request", undefined),
    () => resourceCounterRestorePatch("request", {}),
    () => recordReplacementPatch("system.history", { kept: { a: 1 } }, { stale: 2, kept: { a: 1, removed: 3 } })
  ];
  try {
    globalThis.foundry = {};
    const legacy = cases.map(make => make());
    globalThis.foundry = { data: { operators: { ForcedDeletion: { create: () => gone } } } };
    const native = cases.map(make => make());
    const normalized = legacy.map(patch =>
      Object.fromEntries(
        Object.entries(patch).map(([key, value]) => (key.includes("-=") ? [key.replace("-=", ""), gone] : [key, value]))
      )
    );
    assert.deepEqual(native, normalized);
    assert.deepEqual(native[2], { "system.resourceUses.request": gone });
    assert.deepEqual(native[3], {
      "system.resourceUses.request": {},
      "system.resourceUses.request.epoch": gone,
      "system.resourceUses.request.used": gone
    });
    const replaced = {};
    foundry.data.operators.ForcedReplacement = { create: value => ({ replaced: value }) };
    Object.assign(replaced, Object.fromEntries([replacementEntry("system.history", { only: 1 })]));
    assert.deepEqual(replaced, { "system.history": { replaced: { only: 1 } } });
  } finally {
    globalThis.foundry = previous;
  }
});
