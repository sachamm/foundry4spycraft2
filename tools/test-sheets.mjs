import test from "node:test";
import assert from "node:assert/strict";

// Lightweight sheet harness; Foundry's rendering engine is not available in CI.
class StubSheet {
  constructor(doc) {
    this.actor = doc;
    this.item = doc;
  }
  _prepareSubmitData(_event, _form, formData) {
    return formData.object;
  }
  _onChangeForm(_config, event) {
    return event.target.checked;
  }
  async _processSubmitData(_event, _form, submitData) {
    return { updated: submitData };
  }
}
globalThis.foundry = {
  utils: {
    deleteProperty(object, path) {
      const keys = path.split("."),
        parent = keys.slice(0, -1).reduce((node, key) => node?.[key], object);
      if (parent && Object.hasOwn(parent, keys.at(-1))) delete parent[keys.at(-1)];
    }
  },
  applications: {
    api: { HandlebarsApplicationMixin: Base => Base, ApplicationV2: StubSheet },
    sheets: { ActorSheetV2: StubSheet, ItemSheetV2: StubSheet }
  }
};
Math.clamp ??= (n, low, high) => Math.max(low, Math.min(high, n));
const { SpycraftAgentSheet } = await import("../module/sheets/actor-sheet.mjs");
const { clearEndTurnGuard } = await import("../module/apps/turn-guard.mjs");
const { SpycraftItemSheet, possessionSourceOptions } = await import("../module/sheets/item-sheet.mjs");
const { SpycraftBrowser } = await import("../module/apps/browser.mjs");

test("a new proficiency tick cannot displace an earlier pick, including two unsaved ticks", () => {
  const before = { CONFIG: globalThis.CONFIG, ui: globalThis.ui };
  const warnings = [];
  globalThis.ui = { notifications: { warn: text => warnings.push(text) } };
  globalThis.CONFIG = { SPYCRAFT: { proficiencies: { handgun: { label: "Handgun" }, rifle: { label: "Rifle" } } } };
  const actor = {
    system: {
      proficiencies: { rifle: { proficient: true } },
      proficiencyTotals: {},
      proficiencyPicks: { available: 1 }
    }
  };
  const sheet = new SpycraftAgentSheet(actor);
  const rifle = { name: "system.proficiencies.rifle.proficient", checked: true };
  const handgun = { name: "system.proficiencies.handgun.proficient", checked: true };
  const form = { elements: [handgun, rifle] };
  handgun.form = rifle.form = form;
  try {
    assert.equal(sheet._onChangeForm({}, { target: handgun }), false);
    assert.equal(rifle.checked, true);
    assert.equal(actor.system.proficiencies.rifle.proficient, true);
    assert.match(warnings.at(-1), /Handgun.*no weapon picks/);
    rifle.checked = false;
    handgun.checked = true;
    assert.equal(sheet._onChangeForm({}, { target: handgun }), true, "unticking a pick frees room in the same draft");
    actor.system.proficiencies = {};
    rifle.checked = true;
    assert.equal(sheet._onChangeForm({}, { target: rifle }), false, "the newest unsaved tick is rejected");
    assert.equal(handgun.checked, true);
    actor.system.proficiencyPicks.available = 0;
    actor.system.proficiencyTotals = { handgun: { granted: true } };
    assert.equal(sheet._onChangeForm({}, { target: handgun }), true, "a granted proficiency spends no pick");
  } finally {
    Object.assign(globalThis, before);
  }
});

test("Brace trusts the table, Aim uses weapon proficiency and a sole opponent, and pip refunds clear both", async () => {
  const previous = { game: globalThis.game, canvas: globalThis.canvas, ui: globalThis.ui };
  try {
    globalThis.canvas = null;
    globalThis.ui = { notifications: { info() {}, warn() {} } };
    const opponent = { uuid: "Actor.opponent", name: "Sole opponent", type: "agent", visible: true, system: {} };
    globalThis.game = {
      user: { isGM: false, targets: new Set() },
      actors: [opponent],
      combats: [],
      settings: { get() {} }
    };
    const weapons = ["trained", "untrained"].map(id => ({
      id,
      type: "weapon",
      system: { equipped: true, proficiency: "rifle" }
    }));
    weapons.get = id => weapons.find(item => item.id === id);
    weapons.contents = weapons;
    const actor = {
      uuid: "Actor.aimer",
      name: "Aimer",
      items: weapons,
      flags: {},
      weaponAttack: item => ({ trained: item.id === "trained" }),
      getFlag: (_scope, key) => actor.flags[key],
      setFlag: async (_scope, key, value) => {
        actor.flags[key] = value;
      }
    };
    const combatant = {
      uuid: "Combat.test.Combatant.aimer",
      actor,
      isOwner: true,
      flags: {},
      async update(patch) {
        this.flags.spycraft2 = { ...this.flags.spycraft2, actions: patch["flags.spycraft2.actions"] };
      }
    };
    const combat = { id: "test", round: 1, started: true, combatant, combatants: [combatant] };
    actor.participatingCombat = combat;
    combatant.parent = combat;
    const sheet = new SpycraftAgentSheet(actor);
    sheet.isEditable = true;
    sheet.render = async () => sheet;
    weapons.push({ id: "knife", type: "weapon", system: { equipped: true, proficiency: "hurled" } });
    await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeBrace.call(sheet, null, { dataset: { itemId: "knife" } });
    assert.equal(actor.flags.brace, undefined);
    assert.equal(combatant.flags.spycraft2?.actions, undefined);
    for (const activeFeatNames of [[], ["Marksmanship Basics"]]) {
      const notices = [];
      globalThis.ui.notifications.info = message => notices.push(message);
      actor.system = { activeFeatNames };
      combatant.flags = {};
      await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeBrace.call(sheet, null, { dataset: { itemId: "trained" } });
      assert.equal(combatant.flags.spycraft2?.actions.used, 1);
      assert.equal(actor.flags.brace.weaponId, "trained");
      assert.equal(actor.flags.brace.surface, !activeFeatNames.length);
      assert.match(notices.at(-1), activeFeatNames.length ? /Marksmanship Basics/ : /stable surface/i);
      await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.toggleHalfAction.call(sheet, null, { dataset: { index: "0" } });
      assert.equal(actor.flags.brace, null);
    }
    for (const [id, cost] of [
      ["trained", 1],
      ["untrained", 2]
    ]) {
      actor.flags.aim = null;
      combatant.flags = {};
      await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeAim.call(sheet, null, { dataset: { itemId: id } });
      assert.equal(combatant.flags.spycraft2.actions.used, cost);
      assert.equal(actor.flags.aim.weaponId, id);
      assert.equal(actor.flags.aim.targetUuid, opponent.uuid);
      assert.equal(actor.flags.aim.actionOrigin.cost, cost);
      await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.toggleHalfAction.call(sheet, null, { dataset: { index: "0" } });
      assert.equal(actor.flags.aim, null);
    }
    combatant.flags.spycraft2.actions = { round: 1, used: 1, sources: ["Other action"] };
    await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeAim.call(sheet, null, { dataset: { itemId: "trained" } });
    assert.equal(actor.flags.aim.actionOrigin.firstPip, 1);
    await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.toggleHalfAction.call(sheet, null, { dataset: { index: "0" } });
    assert.equal(actor.flags.aim.actionOrigin.firstPip, 0);
    await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.toggleHalfAction.call(sheet, null, { dataset: { index: "0" } });
    assert.equal(actor.flags.aim, null);
    await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeAim.call(sheet, null, { dataset: { itemId: "trained" } });
    const { spendTurnAction } = await import("../module/apps/gc/combat.mjs");
    await spendTurnAction(combatant, "reset");
    assert.equal(actor.flags.aim, null);
    const other = { ...opponent, uuid: "Actor.other-aim-target", name: "Other target" };
    game.actors.push(other);
    const oldDialog = foundry.applications.api.DialogV2;
    let asked;
    foundry.applications.api.DialogV2 = {
      input: async options => {
        asked = options;
        return { targetUuid: other.uuid };
      }
    };
    try {
      await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeAim.call(sheet, null, { dataset: { itemId: "trained" } });
      assert.match(asked.content, /name="targetUuid"/);
      assert.equal(actor.flags.aim.targetUuid, other.uuid);
      assert.equal(game.user.targets.size, 0, "keyboard choice needs no token hover or target mutation");
      await spendTurnAction(combatant, "reset");
      foundry.applications.api.DialogV2.input = async () => null;
      await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeAim.call(sheet, null, { dataset: { itemId: "trained" } });
      assert.equal(actor.flags.aim, null, "cancellation does not arm Aim");
      assert.equal(combatant.flags.spycraft2.actions.used, 0);
      foundry.applications.api.DialogV2.input = async () => {
        combat.round++;
        return { targetUuid: other.uuid };
      };
      await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.takeAim.call(sheet, null, { dataset: { itemId: "trained" } });
      assert.equal(actor.flags.aim, null, "a changed turn cannot inherit the old choice");
    } finally {
      foundry.applications.api.DialogV2 = oldDialog;
    }
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("End turn refreshes the sheet only after the combat advances", async () => {
  const previous = { game: globalThis.game };
  try {
    globalThis.game = { user: { isGM: false }, messages: [] };
    const actor = { uuid: "Actor.end-turn" };
    const combat = {
      id: "end-turn",
      round: 1,
      started: true,
      combatant: { actor, flags: { spycraft2: { actions: { round: 1, used: 1 } } } },
      async nextTurn() {
        await Promise.resolve();
        this.combatant = { actor: { uuid: "Actor.next" } };
        return "advanced";
      }
    };
    combat.combatant.parent = combat;
    actor.participatingCombat = combat;
    const sheet = new SpycraftAgentSheet(actor);
    let refreshed = false;
    sheet.render = async () => {
      assert.equal(combat.combatant.actor.uuid, "Actor.next");
      refreshed = true;
    };
    // One half action is unspent: the first press only arms the guard and redraws the button, the second ends the turn.
    clearEndTurnGuard();
    let armedDraws = 0;
    const advanced = sheet.render;
    sheet.render = async () => {
      armedDraws += 1;
    };
    assert.equal(await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.endTurn.call(sheet), null);
    assert.equal(armedDraws, 1);
    assert.equal(combat.combatant.actor.uuid, "Actor.end-turn", "the first press leaves the turn where it is");
    clearTimeout(sheet._endTurnGuardTimer);
    sheet.render = advanced;
    assert.equal(await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.endTurn.call(sheet), "advanced");
    assert.equal(refreshed, true);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("Total Defense is undone only by the combatant that took it, on that turn", async () => {
  const previous = { game: globalThis.game, ui: globalThis.ui };
  try {
    const warned = [];
    globalThis.game = { user: { isGM: false }, messages: [] };
    globalThis.ui = { ...previous.ui, notifications: { warn: text => warned.push(text), info() {}, error() {} } };
    const updates = [];
    const actor = {
      uuid: "Actor.twin",
      name: "Twin",
      system: { totalDefense: { combatId: "f1", combatantId: "first", startRound: 1 } },
      update: async change => updates.push(change)
    };
    // A second linked token of the same character is acting: the record is the first one's.
    const second = { id: "second", actor, flags: { spycraft2: { actions: { round: 1, used: 0 } } } },
      combat = { id: "f1", round: 1, started: true, combatant: second };
    second.parent = combat;
    const sheet = new SpycraftAgentSheet(actor);
    sheet.isEditable = true;
    sheet._roundCombatant = () => second;
    sheet.render = async () => {};
    await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.undoTotalDefense.call(sheet);
    assert.deepEqual(updates, [], "another combatant's Total Defense is left alone");
    assert.equal(second.flags.spycraft2.actions.used, 0, "and no action is handed back");
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("continuing setup enters Edit at the requested skill level and focuses the purchase field", async () => {
  const sheet = new SpycraftAgentSheet({}),
    visits = [];
  const field = {
    name: "skillpts.athletics",
    tagName: "INPUT",
    disabled: false,
    parentElement: null,
    scrollIntoView: () => visits.push("reveal"),
    focus: () => visits.push("focus")
  };
  sheet.isEditable = true;
  sheet.changeTab = (tab, group) => visits.push([tab, group]);
  sheet.element = {
    dataset: {},
    querySelector: selector => {
      // The skill search and trained filter are checked so a leftover filter cannot hide the field.
      if ([".skill-search", ".trained-filter"].includes(selector)) return null;
      // A build step is looked up by its pane, which several steps may share a tab with.
      assert.equal(selector, '[data-pane="skills"]');
      return {
        querySelectorAll: selector => {
          assert.equal(selector, '[name^="skillpts."]');
          return [field];
        }
      };
    }
  };
  sheet.render = async () => {
    assert.equal(sheet._editMode, true);
    assert.equal(sheet._skillLevel, 4);
    visits.push("render");
  };
  await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.setupTask.call(sheet, null, {
    dataset: { tab: "skills", skillLevel: "4", order: "30" }
  });
  assert.deepEqual(visits, [["skills", "primary"], "render", "focus"]);
  assert.equal(sheet._open.todo, false);
});

test("read-only sheets cannot enter character setup through a reminder", async () => {
  const sheet = new SpycraftAgentSheet({});
  sheet.isEditable = false;
  sheet.render = () => {
    throw new Error("Unexpected render");
  };
  await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.setupTask.call(sheet, null, { dataset: { tab: "skills" } });
  assert.ok(!sheet._editMode);
});

test("an origin reminder opens its filtered choice browser first, then enters the destination in Edit", async () => {
  const sheet = new SpycraftAgentSheet({}),
    visits = [],
    original = SpycraftBrowser.prototype.render;
  sheet.isEditable = true;
  sheet.changeTab = (tab, group) => visits.push([tab, group]);
  sheet.element = { querySelector: () => null };
  sheet.render = async () => {
    assert.equal(sheet._editMode, true);
    visits.push("sheet");
  };
  SpycraftBrowser.prototype.render = function (force) {
    assert.equal(force, true);
    assert.equal(this.actor, sheet.actor);
    visits.push([this.itemType, this.filters.group]);
    return this;
  };
  try {
    await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.setupTask.call(sheet, null, {
      dataset: { tab: "main", order: "1", type: "origin", originType: "talent" }
    });
    // The browser opens before the sheet redraws, so keys typed straight away reach its search box.
    assert.deepEqual(visits, [["origin", "talent"], ["play", "primary"], "sheet"]);
  } finally {
    if (original) SpycraftBrowser.prototype.render = original;
    else delete SpycraftBrowser.prototype.render;
  }
});

test("agent sheet maps per-level skills, contacts and class selections into updates", async () => {
  const calls = [];
  const actor = {
    isOwner: true,
    uuid: "Actor.sheet",
    system: {
      level: 2,
      progression: [
        { classId: "pointman", skills: { bluff: 1 }, vitality: 0 },
        { classId: "pointman", skills: {}, vitality: 5 }
      ],
      contacts: [{ name: "Old", rank: 1, notes: "" }],
      subplots: []
    },
    updateEmbeddedDocuments: async (_type, updates) => {
      calls.push(updates);
    }
  };
  const sheet = new SpycraftAgentSheet(actor);
  sheet._skillLevel = 1;
  const formData = {
    object: {
      "skillpts.bluff": 2,
      "progression.1.vitality": 7,
      "contacts.0.name": "Madeleine",
      "choice.classitem.0": "3",
      "system.skills.bluff.misc": "1"
    }
  };
  const update = sheet._prepareSubmitData(null, null, formData, {});
  assert.equal(update["system.progression"][0].skills.bluff, 2);
  assert.equal(update["system.progression"][1].vitality, 5);
  assert.equal(update["system.contacts"][0].name, "Madeleine");
  assert.equal(update["system.skills.bluff.misc"], "1");
  assert.ok(!("choice.classitem.0" in update));
  await sheet._processSubmitData(null, null, update, {});
  assert.deepEqual(calls, [[{ _id: "classitem", "system.choices.0": 3 }]]);
});

test("item sheet saves structured bonuses and prerequisites from text fields", () => {
  const item = { system: { bonuses: [{ target: "defense", value: "1", level: 0 }] } };
  const sheet = new SpycraftItemSheet(item);
  const data = {
    object: {
      "bonuses.0.target": "saves.ref",
      "bonuses.0.value": "2",
      "bonuses.0.level": "3",
      prereqJSON: '{"type":"level","min":4}'
    }
  };
  const out = sheet._prepareSubmitData(null, null, data, {});
  assert.deepEqual(out["system.bonuses"], [{ target: "saves.ref", value: "2", level: 3 }]);
  assert.deepEqual(out["system.prerequisites"], { type: "level", min: 4 });
});

test("equipping armor unequips the previous armor in one batch", async () => {
  const first = { id: "a", type: "armor", system: { equipped: true } };
  const second = { id: "b", type: "armor", system: { equipped: false } };
  let updates = null;
  const actor = {
    items: {
      get: id => (id === "a" ? first : second),
      filter: fn => [first, second].filter(fn)
    },
    updateEmbeddedDocuments: async (_type, batch) => {
      updates = batch;
    }
  };
  const sheet = new SpycraftAgentSheet(actor);
  const target = { closest: () => ({ dataset: { itemId: "b" } }) };
  await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.itemEquip.call(sheet, null, target);
  assert.deepEqual(updates, [
    { _id: "a", "system.equipped": false },
    { _id: "b", "system.equipped": true }
  ]);
});

test("Main origin selections are persisted to their embedded origin item", async () => {
  let updates;
  const actor = {
    system: { level: 1, progression: [], contacts: [], subplots: [] },
    updateEmbeddedDocuments: async (_type, value) => {
      updates = value;
    }
  };
  const sheet = new SpycraftAgentSheet(actor);
  const out = sheet._prepareSubmitData(
    null,
    null,
    { object: { "originChoice.origin1.up": "dex", "originChoice.origin1.threatSkill": "notice" } },
    {}
  );
  assert.deepEqual(out, {});
  await sheet._processSubmitData(null, null, out, {});
  assert.deepEqual(updates, [
    { _id: "origin1", "system.originChoices.up": "dex", "system.originChoices.threatSkill": "notice" }
  ]);
});

test("class skill target fields persist as embedded class choices", () => {
  const actor = { system: { level: 4, progression: [], contacts: [], subplots: [] } };
  const sheet = new SpycraftAgentSheet(actor);
  const data = {
    object: { "classSkillChoice.adv.byAnyMeans4": "acrobatics", "classSkillChoice.face.choice0": "bluff" }
  };
  const out = sheet._prepareSubmitData(null, null, data, {});
  assert.deepEqual(out, {});
  assert.deepEqual(sheet._pendingItemUpdates, {
    adv: { "system.skillChoices.byAnyMeans4": "acrobatics" },
    face: { "system.skillChoices.choice0": "bluff" }
  });
});

test("inherited class subchoices persist their option and skill on the owning item", () => {
  const actor = { system: { level: 6, progression: [], contacts: [], subplots: [] } },
    sheet = new SpycraftAgentSheet(actor);
  const out = sheet._prepareSubmitData(
    null,
    null,
    { object: { "inheritedChoice.pointman.cross0.option": "9", "inheritedChoice.pointman.cross0.skill": "bluff" } },
    {}
  );
  assert.deepEqual(out, {});
  assert.deepEqual(sheet._pendingItemUpdates, {
    pointman: { "system.inheritedChoices.cross0.option": 9, "system.inheritedChoices.cross0.skill": "bluff" }
  });
});

test("Weapon Specialist mode and proficiency persist on the embedded Soldier item", async () => {
  const actor = {
    system: { progression: [], contacts: [], subplots: [] },
    async updateEmbeddedDocuments(type, updates) {
      this.updates = updates;
    }
  };
  const sheet = new SpycraftAgentSheet(actor);
  const form = {
    object: { "specialistChoice.soldier.9.mode": "proficiency", "specialistChoice.soldier.9.proficiency": "edged" }
  };
  const update = sheet._prepareSubmitData(null, null, form, {});
  await sheet._processSubmitData(null, null, update, {});
  assert.deepEqual(actor.updates, [
    {
      _id: "soldier",
      "system.weaponSpecialist.9.mode": "proficiency",
      "system.weaponSpecialist.9.proficiency": "edged"
    }
  ]);
});

test("auto-submit cannot overwrite dice or health with stale inputs when another field is edited", async () => {
  const sheet = new SpycraftAgentSheet({ uuid: "Actor.sheet" }),
    data = {
      "system.codename": "New",
      "system.actionDice.value": 4,
      "system.vitality.value": 9,
      system: { wounds: { value: 8 }, netWorth: 100000 }
    };
  const result = await sheet._processSubmitData({ target: { name: "system.codename" } }, null, data, {});
  assert.equal(result.updated["system.codename"], "New");
  assert.equal(Object.hasOwn(result.updated, "system.actionDice.value"), false);
  assert.equal(Object.hasOwn(result.updated, "system.vitality.value"), false);
  assert.equal(Object.hasOwn(result.updated.system.wounds, "value"), false);
  assert.equal(Object.hasOwn(result.updated.system, "netWorth"), false);
});
test("an explicitly edited resource retains its requested value while unrelated stale resources are discarded", async () => {
  const sheet = new SpycraftAgentSheet({ uuid: "Actor.sheet" }),
    data = { "system.actionDice.value": 2, "system.wounds.value": 8 };
  const result = await sheet._processSubmitData({ target: { name: "system.actionDice.value" } }, null, data, {});
  assert.equal(result.updated["system.actionDice.value"], 2);
  assert.equal(Object.hasOwn(result.updated, "system.wounds.value"), false);
});

function careerSheet() {
  return new SpycraftAgentSheet({
    uuid: "Actor.career",
    isOwner: true,
    system: {
      level: 2,
      progression: [
        { classId: "soldier", careerEntryId: "first", vitality: 0, intelligenceModifier: 2, skills: { athletics: 4 } },
        { classId: "soldier", careerEntryId: "second", vitality: 0, intelligenceModifier: 2, skills: { notice: 1 } }
      ],
      contacts: [],
      subplots: []
    }
  });
}
test("queued skill edits merge fresh vitality, correction references and unrelated skill purchases", async () => {
  const sheet = careerSheet();
  sheet._skillLevel = 2;
  const data = sheet._prepareSubmitData(null, null, { object: { "skillpts.notice": 2 } }, {});
  let release;
  sheet.actor._actionDieQueue = new Promise(r => (release = r));
  const pending = sheet._processSubmitData({ target: { name: "skillpts.notice" } }, null, data, {});
  const row = sheet.actor.system.progression[1];
  Object.assign(row, { vitality: 9, vitalityRollId: "original", vitalityReviewId: "review" });
  row.skills.resolve = 1;
  release();
  const result = await pending,
    final = result.updated["system.progression"][1];
  assert.equal(final.vitality, 9);
  assert.equal(final.vitalityRollId, "original");
  assert.equal(final.vitalityReviewId, "review");
  assert.deepEqual(final.skills, { notice: 2, resolve: 1 });
  assert.equal(row.skills.notice, 1);
});
test("a stale edit cannot replace a changed skill field, a removed/replaced career row or lost ownership", async () => {
  for (const change of [
    a => (a.system.progression[1].skills.notice = 3),
    a => a.system.progression.pop(),
    a => (a.system.progression[1].careerEntryId = "replacement"),
    a => (a.isOwner = false)
  ]) {
    const sheet = careerSheet();
    sheet._skillLevel = 2;
    const data = sheet._prepareSubmitData(null, null, { object: { "skillpts.notice": 2 } }, {});
    change(sheet.actor);
    await assert.rejects(sheet._processSubmitData(null, null, data, {}), /changed|own/);
  }
});
test("unchanged skill auto-submit and ignored raw vitality fields cannot replay a whole old career array", async () => {
  const sheet = careerSheet();
  sheet._skillLevel = 2;
  const data = sheet._prepareSubmitData(
    null,
    null,
    { object: { "skillpts.notice": 1, "progression.1.vitality": 12 } },
    {}
  );
  sheet.actor.system.progression[1].skills.notice = 3;
  sheet.actor.system.progression[1].vitality = 8;
  const result = await sheet._processSubmitData(null, null, data, {});
  assert.equal(Object.hasOwn(result.updated, "system.progression"), false);
  const raw = sheet._prepareSubmitData(null, null, { object: { "progression.1.vitality": 12 } }, {});
  assert.equal(Object.hasOwn(raw, "system.progression"), false);
});
test("historical Intelligence edits retain fresh class gains; invalid or unplanned career edits fail explicitly", async () => {
  const sheet = careerSheet(),
    data = sheet._prepareSubmitData(null, null, { object: { "progression.1.intelligenceModifier": 3 } }, {});
  sheet.actor.system.progression[1].vitality = 6;
  const result = await sheet._processSubmitData(null, null, data, {});
  assert.equal(result.updated["system.progression"][1].vitality, 6);
  assert.equal(result.updated["system.progression"][1].intelligenceModifier, 3);
  for (const value of ["bad", -1, 0.5])
    assert.throws(
      () => sheet._prepareSubmitData(null, null, { object: { "skillpts.notice": value } }, {}),
      /nonnegative whole/
    );
  assert.throws(
    () => sheet._prepareSubmitData(null, null, { object: { "progression.1.intelligenceModifier": "bad" } }, {}),
    /whole number/
  );
  await assert.rejects(sheet._processSubmitData(null, null, { "system.progression": [] }, {}), /career form/);
});

test("Ready to play exits Edit and opens the Play tab", async () => {
  const sheet = new SpycraftAgentSheet({});
  sheet.isEditable = true;
  sheet._editMode = true;
  sheet.tabGroups = { primary: "gear" };
  let renders = 0;
  sheet.render = () => renders++;
  await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.toggleEditMode.call(sheet);
  assert.equal(sheet._editMode, false);
  assert.equal(sheet.tabGroups.primary, "play");
  assert.equal(renders, 1);
});

test("a gear setup correction opens the source editor without assigning Wealth or changing the weapon", async () => {
  const renders = [];
  const item = {
    id: "high-caliber",
    system: { caliber: 5, possessionSource: "" },
    sheet: { render: async options => renders.push(options), bringToFront() {} }
  };
  const sheet = new SpycraftAgentSheet({ items: new Map([[item.id, item]]) });
  sheet.isEditable = true;
  sheet._open = {};
  sheet.changeTab = () => {};
  sheet.render = async () => {};
  await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.setupTask.call(sheet, null, {
    dataset: { tab: "gear", order: "61", field: `item:${item.id}:system.possessionSource` }
  });
  assert.deepEqual(item.system, { caliber: 5, possessionSource: "" });
  assert.deepEqual(renders, [{ force: true, focusField: "system.possessionSource" }]);
});

test("a triggered readied attack stays bright only during its unspent interrupted turn", async () => {
  const { markOffTurn } = await import("../module/sheets/actor-sheet.mjs");
  const before = globalThis.game;
  const fired = { round: 3, turn: 1, used: false };
  const actor = { uuid: "Actor.ready" };
  const own = { actor, flags: { spycraft2: { readiedTriggered: fired } } };
  actor.participatingCombat = {
    started: true,
    round: 3,
    turn: 1,
    combatant: { actor: { uuid: "Actor.interrupted" } },
    combatants: [own]
  };
  globalThis.game = { user: { isGM: false } };
  const draw = () => {
    const classes = new Set();
    const button = { dataset: {}, getAttribute() {}, setAttribute() {}, classList: { add: name => classes.add(name) } };
    markOffTurn({ querySelectorAll: selector => (selector.includes("rollAttack") ? [button] : []) }, actor);
    return classes.has("sc2-off-turn");
  };
  try {
    assert.equal(draw(), false);
    fired.used = true;
    assert.equal(draw(), true);
    fired.used = false;
    fired.lapsed = true;
    assert.equal(draw(), true);
    fired.lapsed = false;
    actor.participatingCombat.turn++;
    assert.equal(draw(), true);
  } finally {
    globalThis.game = before;
  }
});

test("an agent's item offers a feat's Possession source only with that feat, or when already chosen (NP1-03)", () => {
  const all = { "": "none", wealth: "w", gcGrant: "g", favoredGear: "f", bugBasics: "b", superiorDocumentation: "s" };
  const agent = feats => ({ type: "agent", system: { activeFeatNames: feats } });
  const item = (actor, possessionSource = "") => ({ actor, system: { possessionSource } });
  assert.deepEqual(Object.keys(possessionSourceOptions(item(agent([])), all)), ["", "wealth", "gcGrant"]);
  assert.deepEqual(Object.keys(possessionSourceOptions(item(agent(["Bug Basics"])), all)), [
    "",
    "wealth",
    "gcGrant",
    "bugBasics"
  ]);
  assert.ok("favoredGear" in possessionSourceOptions(item(agent([]), "favoredGear"), all));
  assert.deepEqual(possessionSourceOptions(item(null), all), all);
  // Caliber 0, Common Items, ammunition-only, and sampleAmmunition items do not offer Wealth unless already selected (#444).
  for (const extra of [
    { system: { caliber: 0 } },
    { system: { caliber: 1, common: true } },
    { system: { caliber: 0, ammunitionOnly: true } },
    { system: { caliber: 0 }, flags: { spycraft2: { sampleAmmunition: { includedStockpiles: 1 } } } }
  ]) {
    assert.ok(!("wealth" in possessionSourceOptions({ actor: agent([]), ...extra }, all)));
    assert.ok(
      "wealth" in
        possessionSourceOptions(
          { actor: agent([]), ...extra, system: { ...extra.system, possessionSource: "wealth" } },
          all
        )
    );
  }
});

test("Escape closes a sheet from its own buttons, but not from a field, a dialog or a menu (XP1-27)", async () => {
  const { escapeCloses, installEscapeClose } = await import("../module/sheets/escape-close.mjs");
  const target = (tagName, extra = {}) => ({ tagName, closest: () => null, ...extra });
  const press = (node, extra = {}) => ({ key: "Escape", target: node, ...extra });
  assert.equal(escapeCloses(press(target("BUTTON"))), true);
  assert.equal(escapeCloses(press(target("A"))), true);
  assert.equal(escapeCloses(press(target("INPUT", { type: "checkbox" }))), true);
  assert.equal(escapeCloses(press(target("INPUT", { type: "text" }))), false);
  assert.equal(escapeCloses(press(target("INPUT", { type: "number" }))), false);
  assert.equal(escapeCloses(press(target("TEXTAREA"))), false);
  assert.equal(escapeCloses(press(target("SELECT"))), false);
  assert.equal(escapeCloses(press(target("DIV", { isContentEditable: true }))), false);
  // Inside a dialog or a menu: the selector names each kind.
  for (const kind of ["dialog", "[role='dialog']", "[role='menu']", "[role='listbox']"])
    assert.equal(
      escapeCloses(press(target("BUTTON", { closest: selector => (selector.split(", ").includes(kind) ? {} : null) }))),
      false,
      kind
    );
  // A context menu open in the document closes first.
  assert.equal(
    escapeCloses(
      press(
        target("BUTTON", { ownerDocument: { querySelector: selector => (selector === "#context-menu" ? {} : null) } })
      )
    ),
    false
  );
  assert.equal(escapeCloses(press(target("BUTTON", { ownerDocument: { querySelector: () => null } }))), true);
  assert.equal(escapeCloses(press(target("BUTTON"), { defaultPrevented: true })), false);
  assert.equal(escapeCloses({ key: "Enter", target: target("BUTTON") }), false);
  // One listener per sheet element, however often the sheet redraws.
  const listeners = [];
  let closed = 0;
  const app = {
    element: { dataset: {}, addEventListener: (type, fn) => listeners.push([type, fn]) },
    close: () => closed++
  };
  installEscapeClose(app);
  installEscapeClose(app);
  assert.equal(listeners.length, 1);
  const event = { ...press(target("BUTTON")), preventDefault() {}, stopPropagation() {} };
  listeners[0][1](event);
  assert.equal(closed, 1);
});

test("Play folds the reference figures closed at the end of the tab; Edit shows them as before (XP1-31)", async () => {
  const { createEnvironment } = await import("./lib/hbs-harness.mjs");
  const env = createEnvironment();
  const render = editMode =>
    env.render("systems/spycraft2/templates/actor/agent-main.hbs", { editMode }, { root: { editMode } });
  const play = render(false);
  const fold = play.indexOf('<details class="play-reference play-only" data-key="play-reference">');
  assert.ok(fold > 0, "the fold is drawn in Play");
  assert.ok(play.indexOf('class="cols main-reference"') > fold, "the reference sits inside it");
  assert.ok(fold > play.indexOf('class="combat-toolbox'), "after the combat tools");
  assert.doesNotMatch(play.slice(fold, play.indexOf(">", fold)), /\bopen\b/, "closed until opened");
  const edit = render(true);
  assert.doesNotMatch(edit, /play-reference/);
  assert.match(edit, /class="cols main-reference"/);
});

test("skill pin actions persist the selected skill and preserve other pins", async () => {
  const saved = ["notice"];
  const actor = {
    getFlag(scope, key) {
      assert.equal(scope, "spycraft2");
      assert.equal(key, "playSkills");
      return [...saved];
    },
    async setFlag(scope, key, values) {
      assert.equal(scope, "spycraft2");
      assert.equal(key, "playSkills");
      saved.splice(0, saved.length, ...values);
    }
  };
  const sheet = new SpycraftAgentSheet(actor);
  const action = SpycraftAgentSheet.DEFAULT_OPTIONS.actions.pinPlaySkill;
  const target = { dataset: { skill: "athletics" } };
  await action.call(sheet, {}, target);
  assert.deepEqual(saved, ["notice", "athletics"]);
  await action.call(sheet, {}, target);
  assert.deepEqual(saved, ["notice"]);
});

// The rule-override review's place on the sheet (docs/design/player-experience.md §9), run rather than read: Done
// and the chip each ask it once, and its "back" answer keeps or reopens Edit.
test("Done and the override chip run the review, and Back keeps the sheet in Edit", async () => {
  const { toggleEditMode, reviewOverrides, jumpToOpenRoll } = SpycraftAgentSheet.DEFAULT_OPTIONS.actions;
  const sheet = (answer, state = {}) => ({
    isEditable: true,
    _editMode: true,
    tabGroups: { primary: "skills" },
    reviews: 0,
    renders: 0,
    async reviewRuleOverrides() {
      this.reviews += 1;
      return answer;
    },
    render() {
      this.renders += 1;
      return this;
    },
    ...state
  });
  // Done, with Back to Edit: still editing, on the same tab, drawn again.
  const back = sheet("back");
  await toggleEditMode.call(back);
  assert.deepEqual([back.reviews, back._editMode, back.tabGroups.primary, back.renders], [1, true, "skills", 1]);
  // Done, review passed: Play opens on its own tab.
  const done = sheet("proceed");
  await toggleEditMode.call(done);
  assert.deepEqual([done.reviews, done._editMode, done.tabGroups.primary, done.renders], [1, false, "play", 1]);
  // Entering Edit asks nothing.
  const entering = sheet("back", { _editMode: false });
  await toggleEditMode.call(entering);
  assert.deepEqual([entering.reviews, entering._editMode], [0, true]);
  // The chip from Play: the review runs, and Back opens Edit; any other answer leaves the mode alone.
  const chipBack = sheet("back", { _editMode: false });
  await reviewOverrides.call(chipBack);
  assert.deepEqual([chipBack.reviews, chipBack._editMode, chipBack.renders], [1, true, 1]);
  const chipDone = sheet("proceed", { _editMode: false });
  await reviewOverrides.call(chipDone);
  assert.deepEqual([chipDone.reviews, chipDone._editMode, chipDone.renders], [1, false, 1]);
  // A sheet that cannot be edited does neither.
  const locked = sheet("back", { isEditable: false });
  await toggleEditMode.call(locked);
  assert.equal(await reviewOverrides.call(locked), null);
  assert.deepEqual([locked.reviews, locked._editMode, locked.renders], [0, true, 0]);
  // The rail's open-roll link is an action of the same sheet.
  assert.equal(typeof jumpToOpenRoll, "function");
});

test("HUD Aim reserves its final cost once and only rolls back its own receipt", async t => {
  const { hudActionsFor } = await import("../module/sheets/actor-sheet.mjs");
  const { commitHudStance } = await import("../module/apps/hud-operations.mjs");
  const { spendTurnAction } = await import("../module/apps/gc/combat.mjs");
  const { combatStamp } = await import("../module/apps/turn-guard.mjs");
  const previous = {
    game: globalThis.game,
    canvas: globalThis.canvas,
    ui: globalThis.ui,
    ChatMessage: globalThis.ChatMessage
  };
  t.after(() => Object.assign(globalThis, previous));
  globalThis.canvas = null;
  globalThis.ui = { notifications: { warn() {}, info() {} } };
  globalThis.ChatMessage = { create: async () => {} };
  const opponent = { uuid: "Actor.opponent", name: "Opponent", type: "agent", visible: true, system: {} };
  globalThis.game = {
    user: { id: "player", isGM: false, targets: new Set() },
    actors: [opponent],
    combats: [],
    settings: { get() {} }
  };
  for (const mode of ["half", "full", "advance", "fail", "competing", "newer", "round"]) {
    const weapon = { id: "w", type: "weapon", system: { equipped: true, proficiency: "rifle" } };
    const prior = { targetUuid: "Actor.old" },
      newer = { targetUuid: "Actor.new" };
    const need = mode === "full" ? 2 : 1;
    const actor = {
      uuid: "Actor.aimer",
      type: "agent",
      isOwner: true,
      name: "Aimer",
      system: {},
      flags: { spycraft2: { aim: prior } },
      items: { get: () => weapon, contents: [weapon] },
      weaponAttack: () => ({ trained: need === 1 }),
      getFlag: (_, key = "aim") => actor.flags.spycraft2[key],
      async update(patch) {
        this.flags.spycraft2.aim = patch["flags.spycraft2.aim"];
      },
      async setFlag(_, key, value) {
        assert.equal(c.flags.spycraft2.actions.used, need);
        this.flags.spycraft2[key] = value;
        if (mode === "competing" || mode === "fail") await spendTurnAction(c, "half", { label: "Move" });
        if (mode === "fail") throw Error("write failed");
        if (mode === "advance" || mode === "newer") combat.turn++;
        if (mode === "newer") this.flags.spycraft2.aim = newer;
        if (mode === "round") {
          combat.round++;
          c.flags.spycraft2.actions = { round: 2, used: 1, sources: ["Move"] };
        }
      }
    };
    const c = {
      id: "c",
      actor,
      isOwner: true,
      flags: { spycraft2: {} },
      async update(p) {
        this.flags.spycraft2.actions = p["flags.spycraft2.actions"];
      }
    };
    const combat =
      (c.parent =
      actor.participatingCombat =
        { id: "fight", started: true, combatant: c, combatants: [c], turn: 0, round: 1 });
    const stamp = combatStamp(actor, c);
    const validate = () => assert.deepEqual(combatStamp(actor, c), stamp);
    const run = hudActionsFor(
      actor,
      { combatant: c },
      () => {},
      validate,
      null,
      aim => commitHudStance(actor, stamp, aim, validate)
    );
    const result = run("takeAim", null, { dataset: { itemId: "w" } });
    if (["half", "full", "competing"].includes(mode)) {
      await result;
      assert.equal(actor.getFlag().targetUuid, opponent.uuid);
      assert.equal(actor.getFlag().actionReceipt.cost, need);
      assert.deepEqual(
        c.flags.spycraft2.actions.sources,
        mode === "competing" ? ["Aim", "Move"] : Array(need).fill("Aim")
      );
    } else {
      await assert.rejects(result, mode === "fail" ? /write failed/ : /turn or Aim/);
      assert.deepEqual(actor.getFlag(), mode === "newer" ? newer : prior);
      assert.deepEqual(c.flags.spycraft2.actions.sources, ["fail", "round"].includes(mode) ? ["Move"] : []);
    }
  }
});
