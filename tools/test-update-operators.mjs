import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { parse } from "espree";
import { resourceCounterRestorePatch } from "../module/rules/limited-uses.mjs";
import { brightIdeaMigrationPlan } from "../module/rules/bright-idea.mjs";
import { reserveRollbackPatch } from "../module/rules/reserve-transactions.mjs";

class ForcedDeletion {
  static create() {
    return new ForcedDeletion();
  }
}

test("system update keys use deletion operators rather than deprecated key prefixes", async () => {
  async function inspect(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
      if (entry.isDirectory()) await inspect(path);
      else if (entry.name.endsWith(".mjs")) {
        const source = await readFile(path, "utf8");
        const tree = parse(source, { ecmaVersion: "latest", sourceType: "module", range: true });
        function walk(node) {
          if (!node || typeof node !== "object") return;
          const key =
            node.type === "Property"
              ? node.key
              : node.type === "AssignmentExpression" && node.left.type === "MemberExpression" && node.left.computed
                ? node.left.property
                : null;
          if (key) assert.ok(!source.slice(...key.range).includes("-="), path.pathname);
          for (const child of Object.values(node)) {
            if (Array.isArray(child)) child.forEach(walk);
            else if (child && typeof child === "object") walk(child);
          }
        }
        walk(tree);
      }
    }
  }
  await inspect(new URL("../module/", import.meta.url));
});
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
