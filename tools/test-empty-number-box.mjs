import test from "node:test";
import assert from "node:assert/strict";

// The data models' real schemas, read through stand-ins for Foundry's field classes: a test fails if a field the
// sheets show stops being a number that cannot be empty.
class Field {
  constructor(options = {}) {
    Object.assign(this, options);
  }
}
// Foundry's own defaults: a number field may be empty unless its options say otherwise.
class NumberField extends Field {
  constructor(options = {}) {
    super({ nullable: true, initial: null, ...options });
  }
}
class SchemaField extends Field {
  constructor(fields, options) {
    super(options);
    this.fields = fields;
  }
}
class ArrayField extends Field {
  constructor(element, options) {
    super(options);
    this.element = element;
  }
}
const fields = { NumberField, SchemaField, ArrayField };
for (const name of ["BooleanField", "HTMLField", "ObjectField", "StringField"]) fields[name] = class extends Field {};

/**
 * Stands in for Foundry's document sheet. Its last step cleans the submit data against the schema, and that step
 * turns `null` on a number that may not be null into the field's starting value (fields.mjs, `DataField#clean`).
 */
class StubSheet {
  constructor(doc) {
    this.document = this.actor = this.item = doc;
    this.isEditable = true;
  }
  _prepareSubmitData(_event, _form, formData) {
    const data = formData.object;
    for (const [key, value] of Object.entries(data)) {
      const field = this.document.getFieldForProperty(key);
      if (value === null && field instanceof NumberField && !field.nullable) data[key] = field.initial;
    }
    return data;
  }
}
globalThis.foundry = {
  utils: {},
  abstract: { TypeDataModel: class {} },
  data: { fields },
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubSheet },
    sheets: { ActorSheetV2: StubSheet, ItemSheetV2: StubSheet }
  }
};
Math.clamp ??= (n, low, high) => Math.max(low, Math.min(high, n));
const { SPYCRAFT } = await import("../module/config.mjs");
globalThis.CONFIG = { SPYCRAFT };
const { SpycraftAgentSheet, SpycraftNpcSheet } = await import("../module/sheets/actor-sheet.mjs");
const { SpycraftVehicleSheet } = await import("../module/sheets/vehicle-sheet.mjs");
const { SpycraftItemSheet } = await import("../module/sheets/item-sheet.mjs");
const { AgentData, NpcData, VehicleActorData } = await import("../module/data/actor.mjs");
const { GearData } = await import("../module/data/item.mjs");

/** A document that answers `getFieldForProperty` from its type's schema, as Foundry's does. */
function documentOf(Model, system) {
  const schema = new SchemaField(Model.defineSchema());
  return {
    system,
    _source: { system },
    getFieldForProperty(key) {
      const [root, ...path] = key.split(".");
      if (root !== "system") return undefined;
      let field = schema;
      for (const part of path) {
        field = field instanceof SchemaField ? field.fields[part] : undefined;
        if (!field) return undefined;
      }
      return field;
    }
  };
}

/** A number box as the browser holds it: `value` is what is typed, `defaultValue` what the sheet drew. */
const box = (name, drawn, typed = "", label = "") => ({
  type: "number",
  name,
  value: typed,
  defaultValue: String(drawn),
  getAttribute: attribute => (attribute === "aria-label" ? label : null),
  closest: () => null
});
/** The form and the data Foundry reads from it: an empty number box is read as `null`. */
function submission(boxes, others = {}) {
  const form = { querySelectorAll: () => boxes };
  const object = { ...others };
  for (const field of boxes) object[field.name] = field.value === "" ? null : Number(field.value);
  return { form, formData: { object } };
}
function withNotices(run) {
  const before = globalThis.ui;
  const notices = [];
  globalThis.ui = { notifications: { warn: message => notices.push(String(message)) } };
  try {
    return run(notices);
  } finally {
    globalThis.ui = before;
  }
}

const agentSystem = () => ({
  level: 1,
  xp: 25000,
  reputation: 9,
  vitality: { value: 47, max: 60 },
  wounds: { value: 12, max: 12 },
  actionDice: { value: 3 },
  progression: [],
  contacts: [],
  subplots: [],
  skillFortes: [],
  skills: {}
});

test("agent sheet: an emptied vitality, wounds, XP, reputation or action dice box keeps the stored number", () => {
  withNotices(notices => {
    const sheet = new SpycraftAgentSheet(documentOf(AgentData, agentSystem()));
    const boxes = [
      box("system.vitality.value", 47, "", "Vitality"),
      box("system.wounds.value", 12, "", "Wounds"),
      box("system.xp", 25000, "", "XP"),
      box("system.reputation", 9, "", "Reputation"),
      box("system.actionDice.value", 3, "", "Action dice")
    ];
    const { form, formData } = submission(boxes, { "system.codename": "Vector" });
    const data = sheet._prepareSubmitData(null, form, formData, undefined);
    for (const field of boxes) {
      assert.equal(field.name in data, false, `${field.name} is left out of the save`);
      assert.equal(field.value, field.defaultValue, `${field.name} shows its stored number again`);
    }
    assert.equal(data["system.codename"], "Vector", "the rest of the form still saves");
    assert.equal(notices.length, 5);
    assert.equal(notices[0], "Vitality can't be empty, so it stays at 47. Type a number to change it.");
    assert.equal(notices[2], "XP can't be empty, so it stays at 25000. Type a number to change it.");
  });
});

test("agent sheet: a typed number saves, and a number that may be empty still saves as empty", () => {
  withNotices(notices => {
    const sheet = new SpycraftAgentSheet(documentOf(AgentData, agentSystem()));
    const boxes = [
      box("system.vitality.value", 47, "0", "Vitality"),
      // Blank means "use the agent's own Intelligence modifier": the field is nullable and keeps its own handling.
      box("system.startingIntelligenceModifier", 2, "", "Starting Intelligence modifier")
    ];
    const { form, formData } = submission(boxes);
    const data = sheet._prepareSubmitData(null, form, formData, undefined);
    assert.equal(data["system.vitality.value"], 0);
    assert.equal(data["system.startingIntelligenceModifier"], null);
    assert.equal(boxes[1].value, "");
    assert.deepEqual(notices, []);
  });
});

test("agent sheet: a box the sheet handles under its own name, or drew empty, is not treated as emptied", () => {
  withNotices(notices => {
    const system = agentSystem();
    system.progression = [{ skills: { notice: 2 } }];
    const sheet = new SpycraftAgentSheet(documentOf(AgentData, system));
    sheet._skillLevel = 1;
    const boxes = [box("skillpts.notice", 2, "", "Notice ranks"), box("system.reputation", "", "", "Reputation")];
    const { form, formData } = submission(boxes);
    const data = sheet._prepareSubmitData(null, form, formData, undefined);
    assert.deepEqual(data["system.progression"][0].skills, {}, "an emptied skill box still clears its ranks");
    assert.equal(boxes[0].value, "");
    assert.equal(data["system.reputation"], AgentData.defineSchema().reputation.initial, "left to Foundry");
    assert.deepEqual(notices, []);
  });
});

test("NPC sheet: emptied vitality and wounds boxes, current and maximum, keep the stored numbers", () => {
  withNotices(notices => {
    const system = { vitality: { value: 31, max: 40 }, wounds: { value: 14, max: 14 }, threatLevel: 5 };
    const sheet = new SpycraftNpcSheet(documentOf(NpcData, system));
    const boxes = [
      box("system.vitality.value", 31, "", "Current vitality"),
      box("system.vitality.max", 40, "", "Maximum vitality"),
      box("system.wounds.value", 14, "", "Current wounds"),
      box("system.wounds.max", 14, "", "Maximum wounds")
    ];
    const { form, formData } = submission(boxes, { "system.threatLevel": 6 });
    const data = sheet._prepareSubmitData(null, form, formData, undefined);
    assert.deepEqual(data, { "system.threatLevel": 6 });
    assert.deepEqual(
      boxes.map(field => field.value),
      ["31", "40", "14", "14"]
    );
    assert.equal(notices[1], "Maximum vitality can't be empty, so it stays at 40. Type a number to change it.");
    assert.equal(notices.length, 4);
  });
});

test("vehicle sheet: an emptied number box keeps the stored number", () => {
  withNotices(notices => {
    const sheet = new SpycraftVehicleSheet(documentOf(VehicleActorData, { fuelUsed: 3, defense: 12 }));
    const boxes = [box("system.fuelUsed", 3, "", "Fuel used"), box("system.defense", 12, "14", "Defense")];
    const { form, formData } = submission(boxes);
    const data = sheet._prepareSubmitData(null, form, formData, undefined);
    assert.deepEqual(data, { "system.defense": 14 });
    assert.equal(boxes[0].value, "3");
    assert.deepEqual(notices, ["Fuel used can't be empty, so it stays at 3. Type a number to change it."]);
  });
});

test("item sheet: an emptied number box keeps the stored number, beside the sheet's own fields", () => {
  withNotices(notices => {
    const sheet = new SpycraftItemSheet(documentOf(GearData, { quantity: 6, weight: 2.5, bonuses: [] }));
    const boxes = [box("system.quantity", 6, "", "Quantity"), box("system.weight", 2.5, "", "")];
    const { form, formData } = submission(boxes, { grantsText: "a, b" });
    const data = sheet._prepareSubmitData(null, form, formData, undefined);
    assert.deepEqual(data, { "system.grants": ["a", "b"] });
    assert.deepEqual(
      boxes.map(field => field.value),
      ["6", "2.5"]
    );
    assert.deepEqual(notices, [
      "Quantity can't be empty, so it stays at 6. Type a number to change it.",
      "This box can't be empty, so it stays at 2.5. Type a number to change it."
    ]);
  });
});

test("an emptied box is no longer counted as an unsaved change", () => {
  withNotices(() => {
    const sheet = new SpycraftVehicleSheet(documentOf(VehicleActorData, { fuelUsed: 3 }));
    sheet._dirtyFields = new Map([
      ["system.fuelUsed", { name: "system.fuelUsed", attempted: "", revision: 1 }],
      ["name", { name: "name", attempted: "Sedan", revision: 2 }]
    ]);
    const { form, formData } = submission([box("system.fuelUsed", 3, "", "Fuel used")]);
    sheet._prepareSubmitData(null, form, formData, undefined);
    assert.deepEqual([...sheet._dirtyFields.keys()], ["name"]);
  });
});
