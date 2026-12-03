import test from "node:test";
import assert from "node:assert/strict";
import { resourceCounterRestorePatch } from "../module/rules/limited-uses.mjs";
import { brightIdeaMigrationPlan } from "../module/rules/bright-idea.mjs";
import { reserveRollbackPatch } from "../module/rules/reserve-transactions.mjs";

class ForcedDeletion {
  static create() {
    return new ForcedDeletion();
  }
}
function apply(document, patch, native) {
  for (const [path, value] of Object.entries(patch)) {
    if (native) assert.ok(!path.includes("-="), "native updates must use operators");
    const keys = path.split(".");
    let target = document;
    for (const key of keys.slice(0, -1)) target = target[key] ??= {};
    const last = keys.at(-1);
    if (value instanceof ForcedDeletion) delete target[last];
    else if (last.startsWith("-=")) delete target[last.slice(2)];
    else target[last] = structuredClone(value);
  }
  return document;
}

test("native resource deletion operators preserve the legacy migration and exact rollback results", () => {
  const initial = {
    system: {
      classLevels: { scientist: 7 },
      resourceUses: {
        brightIdea: { epoch: "s", used: 2 },
        brightIdeaScientist: { epoch: "s", used: 1 },
        restored: { epoch: "s", used: 1 },
        removed: { epoch: "s", used: 1 },
        request: { epoch: "s", used: 1 }
      },
      missionReserves: { epoch: "s", attempts: { attempt: { count: 1 }, keep: { count: 2 } } }
    }
  };
  const event = {
    id: "attempt",
    epoch: "s",
    attempt: { count: 1 },
    fields: [],
    ability: { id: "request", reserved: initial.system.resourceUses.request, before: { present: false } }
  };
  const oldFoundry = globalThis.foundry;
  try {
    const results = [false, true].map(native => {
      globalThis.foundry = native ? { data: { operators: { ForcedDeletion } } } : {};
      const actor = structuredClone(initial);
      apply(actor, brightIdeaMigrationPlan(actor.system, { session: "s" }).updates, native);
      apply(actor, resourceCounterRestorePatch("restored", { used: 0 }), native);
      apply(actor, resourceCounterRestorePatch("removed", undefined), native);
      apply(actor, reserveRollbackPatch(actor, event), native);
      assert.deepEqual(actor.system.resourceUses.restored, { used: 0 });
      assert.equal(actor.system.resourceUses.brightIdea, undefined);
      assert.equal(actor.system.resourceUses.brightIdeaScientist.used, 3);
      assert.equal(actor.system.resourceUses.request, undefined);
      assert.equal(actor.system.resourceUses.removed, undefined);
      assert.deepEqual(actor.system.missionReserves.attempts, { keep: { count: 2 } });
      return actor;
    });
    assert.deepEqual(results[1], results[0]);
  } finally {
    globalThis.foundry = oldFoundry;
  }
});
