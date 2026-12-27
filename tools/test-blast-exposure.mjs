import test from "node:test";
import assert from "node:assert/strict";
import { blastExposurePlan, validBlastExposureReview } from "../module/rules/blast-exposure.mjs";
import { blastDamageAt } from "../module/rules/damage-application.mjs";
import { measuredBlastActors } from "../module/apps/blast-dialog.mjs";

test("blast path review preserves ring attenuation, excludes blocked paths and retains failed-cover evidence", () => {
  const targets = [
    { uuid: "Actor.open", distanceFeet: 0 },
    { uuid: "Actor.blocked", distanceFeet: 5, route: "blocked" },
    {
      uuid: "Actor.breached",
      distanceFeet: 10,
      route: "breached",
      coverNote: "GC reviewed the original failed scenery Damage save"
    }
  ];
  const original = structuredClone(targets);
  const plan = blastExposurePlan(40, targets, 5, { shape: "cone" });
  assert.deepEqual(
    plan.targets.map(row => row.damage),
    [40, 0, 10]
  );
  assert.equal(plan.targets[2].coverNote, targets[2].coverNote);
  assert.equal(validBlastExposureReview(plan), true);
  assert.deepEqual(targets, original);
  for (const change of [
    { damage: 100 },
    { routeConfirmed: false },
    { targets: plan.targets.map((row, i) => (i === 2 ? { ...row, damage: 11 } : row)) }
  ])
    assert.equal(validBlastExposureReview({ ...plan, ...change }), false);
});

test("blast geometry requires a known shape, unique targets and evidence for breached cover", () => {
  const target = { uuid: "Actor.target", distanceFeet: 5 };
  assert.throws(() => blastExposurePlan(40, [target], 5, { shape: "bent" }), /circle or cone/);
  assert.throws(() => blastExposurePlan(40, [target, target], 5), /only once/);
  assert.throws(() => blastExposurePlan(40, [{ ...target, route: "breached" }], 5), /failed Damage save/);
  assert.throws(() => blastExposurePlan(40, [{ ...target, coverNote: {} }], 5));
});

test("missing, coerced, negative or nonfinite distances never become Ground Zero", () => {
  for (const feet of [undefined, null, "", "5", NaN, Infinity, -1, Number.MAX_VALUE])
    assert.throws(() => blastDamageAt(40, feet, 5));
  for (const damage of [NaN, Infinity, 1.5, "40"]) assert.throws(() => blastDamageAt(damage, 0, 5));
  for (const increment of [0, -5, NaN, Infinity, 5.5, "5"]) assert.throws(() => blastDamageAt(40, 0, increment));
  assert.deepEqual(blastDamageAt(-2, 0, 5), { rings: 0, damage: 0 });
  assert.deepEqual(blastDamageAt(40, 12, 5), { rings: 3, damage: 5 });
});

test("multiple linked scene tokens cannot overwrite a shared actor with the final outer ring", () => {
  const actor = { uuid: "Actor.shared" },
    near = { actor, ring: 0, damage: 40 },
    far = { actor, ring: 3, damage: 5 };
  const grouped = measuredBlastActors([near, far]).get(actor.uuid);
  assert.equal(grouped.ambiguous, true);
  assert.deepEqual(
    grouped.positions.map(row => row.ring),
    [0, 3]
  );
  assert.equal(near.ring, 0);
});

test("a contained blast adds its bonus at Ground Zero before halving outward, breached containment adds nothing, and smothering adjusts before spread (pp.343–345)", () => {
  // p.345 worked example: 36 rolled + 14 contained bonus = 50 at GZ -> 25 at ring 1 -> 12 at ring 2.
  const targets = [
    { uuid: "Actor.a", distanceFeet: 0 },
    { uuid: "Actor.b", distanceFeet: 5 },
    { uuid: "Actor.c", distanceFeet: 10 },
    { uuid: "Actor.d", distanceFeet: 5, route: "blocked" }
  ];
  const plan = blastExposurePlan(36, targets, 5, { containedBonus: 14 });
  assert.equal(plan.effectiveDamage, 50);
  assert.deepEqual(
    plan.targets.map(row => row.damage),
    [50, 25, 12, 0]
  );
  assert.ok(validBlastExposureReview(plan));
  // Containment adds nothing if the confining space is breached.
  const breached = blastExposurePlan(36, targets, 5, { containedBonus: 14, containedBreached: true });
  assert.deepEqual(
    breached.targets.map(row => row.damage),
    [36, 18, 9, 0]
  );
  assert.ok(validBlastExposureReview(breached));
  // Smothering reduces spreading damage by Constitution while the smotherer takes full rolled damage.
  const covered = blastExposurePlan(40, targets, 5, { smothered: 14, smothererUuid: "Actor.a" });
  assert.deepEqual(
    covered.targets.map(row => row.damage),
    [40, 13, 6, 0]
  );
  assert.equal(covered.targets[0].smotherer, true);
  assert.ok(validBlastExposureReview(covered));
  // Completely smothered or 0-damage blasts cannot be revived by a contained-space bonus.
  const fullySmothered = blastExposurePlan(12, targets, 5, {
    containedBonus: 14,
    smothered: 14,
    smothererUuid: "Actor.a"
  });
  assert.equal(fullySmothered.effectiveDamage, 0);
  assert.deepEqual(
    fullySmothered.targets.map(row => row.damage),
    [12, 0, 0, 0]
  );
  assert.ok(validBlastExposureReview(fullySmothered));
  const zeroBlast = blastExposurePlan(0, targets, 5, { containedBonus: 14 });
  assert.equal(zeroBlast.effectiveDamage, 0);
  assert.deepEqual(
    zeroBlast.targets.map(row => row.damage),
    [0, 0, 0, 0]
  );
  assert.throws(() => blastExposurePlan(40, targets, 5, { containedBonus: -1 }), /contained/);
});
