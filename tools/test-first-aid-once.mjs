// First Aid cut short after it healed is refused when asked again, not applied twice (#616).
import test from "node:test";
import assert from "node:assert/strict";

const hooks = new Map();
globalThis.Hooks = { on: (name, fn) => void hooks.set(name, fn), once() {}, off() {}, callAll() {} };
const notices = [];
globalThis.ui = { notifications: { warn: text => notices.push(text), info: text => notices.push(text) } };
globalThis.foundry = { utils: { randomID: () => "id1", deepClone: value => structuredClone(value) } };
globalThis.Roll = class {
  async evaluate() {
    this.total = 3;
    return this;
  }
};
let posting = true;
globalThis.ChatMessage = {
  getSpeaker: () => ({}),
  // The page closing part way: every write after the healing fails.
  create: async () => {
    if (!posting) throw new Error("the GC's page closed");
    return { id: "note" };
  }
};
globalThis.game = {
  user: { id: "gc", isGM: true },
  users: { activeGM: { id: "gc" }, get: () => null },
  settings: { get: (_scope, key) => (key === "usagePeriods" ? { scene: "scene-7" } : {}) },
  messages: [],
  combats: []
};

const { applyFirstAid } = await import("../module/apps/healing.mjs");

/** A special character on 2 wounds of 10: First Aid returns wounds, and vitality equal to level. */
function patient() {
  const actor = {
    uuid: "Actor.p1",
    id: "p1",
    name: "Vector",
    type: "agent",
    isOwner: true,
    statuses: new Set(),
    effects: [],
    flags: { spycraft2: {} },
    system: { level: 4, vitality: { value: 5, max: 30 }, wounds: { value: 2, max: 10 }, accumulatedDamage: null },
    patches: []
  };
  actor.toObject = () => structuredClone({ system: actor.system, flags: actor.flags });
  actor.update = async patch => {
    actor.patches.push(patch);
    for (const [key, value] of Object.entries(patch)) {
      const path = key.split("."),
        field = path.pop(),
        holder = path.reduce((obj, part) => (obj[part] ??= {}), actor);
      if (field.startsWith("-=")) delete holder[field.slice(2)];
      else holder[field] = value;
    }
  };
  return actor;
}
const check = () => ({
  id: "m1",
  isAuthor: true,
  flags: { spycraft2: { successConfirmed: true, effectiveTotal: 12, skillKey: "medicine", checkId: "first-aid" } },
  async update(patch) {
    for (const [key, value] of Object.entries(patch))
      if (key === "flags.spycraft2.firstAid") this.flags.spycraft2.firstAid = value;
  }
});

test("the healing and its once-a-scene mark reach the patient in one change", async () => {
  const actor = patient(),
    message = check();
  posting = true;
  assert.equal(await applyFirstAid(message, { patient: actor }), true);
  const healed = actor.patches.find(patch => "system.wounds.value" in patch);
  assert.equal(healed["flags.spycraft2.firstAidScene"], "scene-7");
  assert.equal(actor.system.wounds.value, 5);
  assert.equal(message.flags.spycraft2.firstAid.patientUuid, actor.uuid);
});

test("a treatment cut short after it healed is refused when asked again", async () => {
  const actor = patient(),
    message = check();
  posting = false;
  await assert.rejects(applyFirstAid(message, { patient: actor }), /page closed/);
  // Healed, the card not marked: exactly what a GC leaving between the two writes leaves behind.
  const wounds = actor.system.wounds.value,
    vitality = actor.system.vitality.value;
  assert.equal(wounds, 5);
  assert.equal(message.flags.spycraft2.firstAid, undefined);
  posting = true;
  notices.length = 0;
  assert.ok(!(await applyFirstAid(message, { patient: actor })), "not applied a second time");
  assert.match(notices.at(-1), /Vector has already had First Aid this scene/);
  assert.deepEqual([actor.system.wounds.value, actor.system.vitality.value], [wounds, vitality]);
});
