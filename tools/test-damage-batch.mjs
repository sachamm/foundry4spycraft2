import test from "node:test";
import assert from "node:assert/strict";
import { settleDamageBatch, damageBatchLines, alreadyAppliedBatch } from "../module/apps/damage-batch.mjs";

test("a batch retains successes, reports missing and failed targets, and continues after partial damage", async () => {
  const targets = Object.fromEntries(
    ["first", "partial", "last", "refused"].map(uuid => [uuid, { uuid, name: uuid, receipt: null }])
  );
  const attempted = [];
  const result = await settleDamageBatch(
    ["first", "partial", "missing", "last", "refused", "badLookup"].map(targetUuid => ({ targetUuid })),
    {
      resolveTarget: async uuid => {
        if (uuid === "badLookup") throw Error("Target lookup failed");
        return targets[uuid];
      },
      labelTarget: target => target.name,
      receiptFor: target => target.receipt,
      reportFor: target => (target.uuid === "first" ? ["DR 3; vitality reduced by 2."] : []),
      applyTarget: async (_input, target) => {
        attempted.push(target.uuid);
        if (target.uuid === "partial") {
          target.receipt = { state: "needsReview" };
          throw Error("Interrupted after the first component");
        }
        if (target.uuid === "refused") return false;
        target.receipt = { state: "complete" };
        return true;
      }
    }
  );
  assert.deepEqual(attempted, ["first", "partial", "last", "refused"]);
  assert.deepEqual(result.done, ["first", "last"]);
  assert.deepEqual(
    result.outcomes.map(row => row.status),
    ["applied", "review", "notApplied", "applied", "notApplied", "notApplied"]
  );
  const lines = damageBatchLines(result);
  assert.equal(lines.length, 6);
  assert.match(lines[0], /DR 3; vitality reduced by 2/);
  assert.match(lines[1], /partial needs GC review.*Interrupted/);
  assert.match(lines[2], /unavailable target.*unavailable/);
  assert.match(lines[3], /Applied to last/);
  assert.match(lines[5], /Target lookup failed/);
});

test("a completed receipt survives a lost response and is never applied a second time", async () => {
  const target = { uuid: "target", name: "Target", receipt: { state: "applying" } };
  let calls = 0;
  const options = {
    resolveTarget: async () => target,
    labelTarget: target => target.name,
    receiptFor: target => target.receipt,
    applyTarget: async () => {
      calls++;
      target.receipt.state = "complete";
      throw Error("Response lost");
    }
  };
  const first = await settleDamageBatch([{ targetUuid: target.uuid }], options);
  assert.equal(first.outcomes[0].status, "applied");
  const second = await settleDamageBatch([{ targetUuid: target.uuid }], options);
  assert.equal(second.outcomes[0].status, "alreadyApplied");
  assert.equal(calls, 1);
});

test("hidden target names stay out of returned batch outcomes, including failures and an already-applied request", async () => {
  const target = { uuid: "hidden", name: "Private NPC" };
  const result = await settleDamageBatch([{ targetUuid: target.uuid, hideTargetName: true }], {
    resolveTarget: async () => target,
    labelTarget: () => "Private NPC #2",
    reportFor: () => ["Private NPC lost 4 vitality"],
    applyTarget: async () => {
      throw Error("Private NPC #2 needs review");
    }
  });
  assert.doesNotMatch(JSON.stringify(result), /Private NPC/);
  assert.match(result.outcomes[0].reason, /the target needs review/);
  const done = alreadyAppliedBatch(
    [{ targetUuid: "hidden", name: "Private NPC", report: ["Private NPC lost 4 vitality"] }],
    ["hidden"],
    ["hidden"]
  );
  assert.doesNotMatch(JSON.stringify(done), /Private NPC/);
  assert.deepEqual(done.done, ["the target"]);
});
