import test from "node:test";
import assert from "node:assert/strict";
import { checkGuidance as guidance } from "../module/rolls/chat-guidance.mjs";
const checkGuidance = check => guidance({ checkKind: "skill", ...check });

test("a completed cover result replaces the damage-rolled headline with what can reach the target", () => {
  const damage = { checkKind: "damage", rawTotal: 12, coverDamageFrozen: "review" };
  assert.equal(guidance(damage, { afterCover: 0 }).title, "Cover held");
  assert.match(guidance(damage, { afterCover: 0 }).note, /No damage reaches/);
  assert.equal(guidance(damage, { afterCover: 5 }).title, "5 damage after cover");
});

test("guidance never converts a high die or a threat into a confirmed success", () => {
  for (const extra of [{}, { threatConfirmed: true }, { errorConfirmed: true }]) {
    const result = checkGuidance({ rawTotal: 30, checkKind: "attack", ...extra });
    assert.equal(result.title, "Pending");
    assert.match(result.note, /Defense/);
  }
});

test("recorded outcomes and replacement take precedence over pending instructions", () => {
  assert.equal(checkGuidance({ rawTotal: 4, successConfirmed: false }).title, "Failure");
  assert.equal(checkGuidance({ rawTotal: 18, successConfirmed: true }).title, "Success");
  assert.equal(checkGuidance({ rawTotal: 18, attackResolution: { hit: true } }).title, "Hit");
  assert.equal(checkGuidance({ rawTotal: 4, attackResolution: { hit: false } }).title, "Miss");
  assert.equal(checkGuidance({ rawTotal: 1, criticalFailure: true }).title, "Critical failure");
  assert.equal(checkGuidance({ rawTotal: 20, criticalSuccess: true }).title, "Critical success");
  assert.match(checkGuidance({ rawTotal: 18, resolved: true }).note, /follow-up/);
  assert.equal(checkGuidance({ rawTotal: 18, resolved: true }).title, "Finished");
  assert.match(checkGuidance({ rawTotal: 18, successConfirmed: true }).note, /remaining options/);
  assert.equal(checkGuidance({ rawTotal: 18, successConfirmed: true, superseded: true }).title, "Replaced result");
  assert.equal(checkGuidance({}), null);
  assert.equal(checkGuidance({ rawTotal: 9, checkKind: "initiative" }), null);
  assert.equal(checkGuidance({ rawTotal: 9, checkKind: "damage" }).title, "Damage rolled");
  assert.equal(checkGuidance({ rawTotal: 9, checkKind: "damage", resolved: true }).title, "Finished");
  assert.equal(checkGuidance({ rawTotal: 9, checkKind: "damage", damageApplied: [{}] }).title, "Damage applied");
});

test("a result cap that bit is named with its page, apart from an action die's change (U3)", () => {
  const capped = checkGuidance({ rawTotal: 45, effectiveTotal: 40, cap: 40, capped: true });
  assert.equal(capped.change, "45 → 40");
  assert.equal(capped.capped, "Result capped at 40 (p.88).");
  // A boost's own cap is the one that bit after action dice.
  assert.equal(
    checkGuidance({ rawTotal: 38, effectiveTotal: 45, cap: 40, boostCap: 45, capped: true }).capped,
    "Result capped at 45 (p.88)."
  );
  assert.equal(checkGuidance({ rawTotal: 16, effectiveTotal: 25, cap: 40, capped: false }).capped, "");
});

test("queued condition removal remains visible after reload and distinguishes a request that needs review", () => {
  const hit = { checkKind: "attack", rawTotal: 18, attackResolution: { hit: true } };
  assert.match(
    checkGuidance({ ...hit, flatFootedEnd: { state: "waiting" } }).conditionFollowUp,
    /GC's game will clear/
  );
  assert.match(
    checkGuidance({ ...hit, flatFootedEnd: { state: "review", reason: "The round changed." } }).conditionFollowUp,
    /needs GC review: The round changed/
  );
  assert.equal(checkGuidance({ ...hit, flatFootedEnd: { state: "complete" } }).conditionFollowUp, "");
});

test("a dead target explains the cleared step and keeps the paid critical visible", () => {
  const result = guidance(
    { checkKind: "damage", rawTotal: 8 },
    { closedTarget: { name: "Guard", paidCritical: true } }
  );
  assert.match(result.title, /Guard is already dead/);
  assert.match(result.note, /paid critical stays on its attack card/);
  assert.match(result.note, /No dice have been returned/);
});

test("a shot into cover names its Defense the same way before and after the cover review (NG9-01)", async () => {
  const { attackComparison } = await import("../module/rolls/chat-guidance.mjs");
  const roll = { checkKind: "attack", rawTotal: 9, naturalDie: 10 };
  // First resolution: Defense recorded with the cover's +8.
  const before = { ...roll, attackResolution: { defense: 17, cover: { grade: 4, bonus: 8 }, hitsCover: true } };
  // After the review: recorded without it, the cover's bonus kept on the contact.
  const after = {
    ...roll,
    attackResolution: { defense: 9, cover: null, hitsCover: true },
    coverAwaiting: { basis: { coverBonus: 8 } }
  };
  assert.deepEqual(attackComparison(before), ["Attack modifier -1", "Defense 9, 17 with cover"]);
  assert.deepEqual(attackComparison(after), attackComparison(before));
  assert.deepEqual(attackComparison({ ...roll, attackResolution: { defense: 14 } }), [
    "Attack modifier -1",
    "Defense 14"
  ]);
  assert.deepEqual(attackComparison({ ...roll, attackResolution: { defense: 14, defenseHidden: true } }), [
    "Attack modifier -1"
  ]);
});
