import test from "node:test";
import assert from "node:assert/strict";
import { drainedActiveEffectClass, drainedEffectRows, drainedEffectsPlan } from "../module/rules/drained-effects.mjs";
import { drainedEffectFields } from "../module/apps/drained-effects.mjs";

class NativeEffect {
  constructor(target, uuid, { item = false, disabled = false, expired = false } = {}) {
    Object.assign(this, {
      target,
      uuid,
      disabled,
      expired,
      name: "Temporary benefit",
      changes: [{ key: "system.misc.defense", value: "2" }],
      parent: item ? { documentName: "Item", name: "Field kit" } : target
    });
  }
  get isSuppressed() {
    return this.expired;
  }
  get active() {
    return !this.disabled && !this.isSuppressed;
  }
  toObject() {
    return {
      name: this.name,
      changes: this.changes,
      disabled: this.disabled,
      duration: { seconds: 60, startTime: 10 }
    };
  }
}
const Effect = drainedActiveEffectClass(NativeEffect);
function fixture(type = "agent") {
  const actor = { type, flags: { spycraft2: {} } };
  const effects = [
    new Effect(actor, "Actor.agent.ActiveEffect.first"),
    new Effect(actor, "Actor.agent.Item.kit.ActiveEffect.second", { item: true })
  ];
  actor.allApplicableEffects = () => effects.values();
  return { actor, effects };
}

test("every existing actor and transferred item effect needs its own explicit decision", () => {
  const { actor, effects } = fixture(),
    record = { levels: 2 };
  assert.equal(drainedEffectRows(actor)[1].label, "Field kit: Temporary benefit");
  for (const invalid of [undefined, "", true, -1, 3, "01", "1.5"])
    assert.throws(
      () => drainedEffectsPlan(actor, record, { effectChoices: { [effects[0].uuid]: invalid, [effects[1].uuid]: 0 } }),
      /Choose whether/
    );
  const next = drainedEffectsPlan(actor, record, { drainedEffect0: "1", drainedEffect1: "0" });
  assert.deepEqual(next.effectSuspensions, [{ uuid: effects[0].uuid, untilLosses: 1 }]);
  assert.deepEqual(record, { levels: 2 });
});

for (const type of ["agent", "npc"])
  test(`${type} effects return with the chosen lost level, without changing their native data`, () => {
    const { actor, effects } = fixture(type),
      before = effects.map(e => structuredClone(e.toObject()));
    actor.flags.spycraft2.drained = drainedEffectsPlan(
      actor,
      { levels: 2 },
      { effectChoices: { [effects[0].uuid]: 1, [effects[1].uuid]: 2 } }
    );
    assert.deepEqual(
      effects.map(e => e.active),
      [false, false]
    );
    actor.flags.spycraft2.drained.levels = 1;
    assert.deepEqual(
      effects.map(e => e.active),
      [false, true]
    );
    actor.flags.spycraft2.drained.levels = 0;
    assert.deepEqual(
      effects.map(e => e.active),
      [true, true]
    );
    assert.deepEqual(
      effects.map(e => e.toObject()),
      before
    );
  });

test("recovery and Undo cannot revive an expired or disabled effect", () => {
  const { actor, effects } = fixture();
  actor.flags.spycraft2.drained = {
    levels: 1,
    effectSuspensions: effects.map(e => ({ uuid: e.uuid, untilLosses: 1 }))
  };
  effects[0].expired = true;
  effects[1].disabled = true;
  actor.flags.spycraft2.drained = null;
  assert.deepEqual(
    effects.map(e => e.active),
    [false, false]
  );
  effects[0].expired = false;
  assert.equal(effects[0].active, true);
});

test("a later Drained application reviews restored and newly added effects again", () => {
  const { actor, effects } = fixture();
  actor.flags.spycraft2.drained = {
    levels: 1,
    effectSuspensions: [
      { uuid: effects[0].uuid, untilLosses: 2 },
      { uuid: effects[1].uuid, untilLosses: 1 }
    ]
  };
  const fields = drainedEffectFields(actor, 2).filter(f => "select" in f);
  assert.equal(fields[0].selected, "");
  assert.equal(fields[1].selected, 1);
  const next = drainedEffectsPlan(
    actor,
    { ...actor.flags.spycraft2.drained, levels: 2 },
    { drainedEffect0: "0", drainedEffect1: "2" }
  );
  assert.deepEqual(next.effectSuspensions, [{ uuid: effects[1].uuid, untilLosses: 2 }]);
});

test("unlisted effects and non-character targets keep native behavior", () => {
  const { actor, effects } = fixture("vehicle");
  actor.flags.spycraft2.drained = { levels: 2, effectSuspensions: [{ uuid: effects[0].uuid, untilLosses: 1 }] };
  assert.equal(effects[0].active, true);
  actor.type = "agent";
  assert.equal(effects[1].active, true);
  effects[1].changes = [];
  assert.equal(drainedEffectRows(actor).length, 1);
});

test("status-only effects are reviewed, and malformed imported suspension entries cannot prevent loading", () => {
  const { actor, effects } = fixture();
  effects[0].changes = [];
  effects[0].statuses = new Set(["invisible"]);
  assert.equal(drainedEffectRows(actor).length, 2);
  actor.flags.spycraft2.drained = { levels: 1, effectSuspensions: [null, { uuid: effects[0].uuid, untilLosses: "1" }] };
  assert.equal(effects[0].active, true);
  assert.equal(drainedEffectFields(actor, 1).length, 3);
});
