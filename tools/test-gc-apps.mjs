// Drives the Foundry-facing GC tools through minimal stubs. This checks the bookkeeping and wiring;
// it is not a substitute for a live Foundry world.
import test from "node:test";
import assert from "node:assert/strict";
import { SPYCRAFT } from "../module/config.mjs";
import { outsideDuring } from "./lib/outside-change.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const settings = new Map(),
  registered = new Map(),
  messages = [],
  warnings = [];
let dialogAnswers = [],
  confirmAnswers = [],
  diceQueue = [],
  idCounter = 0;
const answer = (...list) => {
  dialogAnswers.push(...list);
};
const dice = (...list) => {
  diceQueue.push(...list);
};
class Roll {
  constructor(formula) {
    this.formula = formula;
  }
  async evaluate() {
    const match = /^(\d+)d(\d+)(?:\s*\+\s*(\d+))?/.exec(this.formula);
    if (!diceQueue.length) throw new Error(`No queued die for ${this.formula}`);
    this.total =
      match && Number(match[1]) > 1
        ? diceQueue.splice(0, Number(match[1])).reduce((a, b) => a + b, 0) + Number(match[3] ?? 0)
        : diceQueue.shift();
    // One die: the natural face is kept apart from the total, as Foundry's own Roll does.
    if (!(match && Number(match[1]) > 1)) this.dice = [{ total: this.total }];
    return this;
  }
  async toMessage(data) {
    messages.push({ content: data.flavor, roll: this.total });
    return data;
  }
}
const makeActor = (id, type, system, extra = {}) => ({
  id,
  uuid: `Actor.${id}`,
  name: extra.name ?? id,
  type,
  system,
  flags: {},
  items: [],
  isOwner: true,
  hasPlayerOwner: type === "agent",
  statuses: new Set(),
  effects: [],
  isToken: false,
  async update(change) {
    for (const [path, value] of Object.entries(change)) {
      const keys = path.split(".");
      let target = this;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete target[key.slice(2)];
      else target[key.replace(/^==/, "")] = structuredClone(value);
    }
    return this;
  },
  async toggleStatusEffect(status, { active }) {
    if (active) this.statuses.add(status);
    else this.statuses.delete(status);
  },
  async createEmbeddedDocuments(_type, [data]) {
    for (const status of data.statuses) this.statuses.add(status);
    const effect = { id: `e${++idCounter}`, ...data };
    this.effects.push(effect);
    return [effect];
  },
  reset() {},
  ...extra
});
const actors = new Map();
globalThis.foundry = {
  utils: {
    escapeHTML,
    randomID: () => `id${++idCounter}`,
    deepClone: value => (value === undefined ? undefined : structuredClone(value)),
    getProperty: (object, path) => path.split(".").reduce((value, key) => value?.[key], object)
  },
  applications: {
    sidebar: {
      AbstractSidebarTab: class {
        async _prepareContext() {
          return {};
        }
        _canRender() {}
        async _onFirstRender() {}
        render() {
          return this;
        }
      }
    },
    api: {
      DialogV2: {
        input: async options => {
          if (!dialogAnswers.length) throw new Error("Unexpected dialog");
          const answer = dialogAnswers.shift();
          return typeof answer === "function" ? answer(options) : answer;
        },
        confirm: async () => {
          const answer = confirmAnswers.length ? confirmAnswers.shift() : true;
          return typeof answer === "function" ? answer() : answer;
        }
      },
      ApplicationV2: class {
        render() {
          return this;
        }
      },
      HandlebarsApplicationMixin: Base => Base
    }
  }
};
globalThis.CONFIG = {
  SPYCRAFT,
  statusEffects: [
    { id: "flat-footed", name: "Flat-footed" },
    { id: "reeling", name: "Reeling" }
  ]
};
globalThis.ui = {
  notifications: {
    warn: message => {
      warnings.push(message);
      return null;
    },
    info: () => null
  },
  combat: { render() {} }
};
globalThis.Roll = Roll;
globalThis.ChatMessage = {
  create: async data => {
    const message = {
      author: game.user,
      ...data,
      id: `message${++idCounter}`,
      uuid: `ChatMessage.message${idCounter}`,
      isOwner: true,
      async update(change) {
        for (const [path, value] of Object.entries(change)) {
          const keys = path.split(".");
          let target = this;
          for (const key of keys.slice(0, -1)) target = target[key] ??= {};
          const key = keys.at(-1);
          if (key.startsWith("-=")) delete target[key.slice(2)];
          else target[key.replace(/^==/, "")] = structuredClone(value);
        }
      }
    };
    messages.push(message);
    return message;
  },
  getSpeaker: () => ({}),
  getWhisperRecipients: () => [{ id: "gm" }]
};
globalThis.Hooks = { on() {}, once() {} };
globalThis.fromUuid = async uuid => [...actors.values()].find(actor => actor.uuid === uuid) ?? null;
globalThis.game = {
  user: { isGM: true, id: "gm" },
  users: { activeGM: { id: "gm" }, get: id => (id === "gm" ? { id, isGM: true, active: true } : undefined) },
  // The mission write path (today's writers are named operations) reads these.
  time: {
    get serverTime() {
      return Date.now();
    }
  },
  journal: (journals => Object.assign(journals, { [Symbol.iterator]: () => journals.values() }))(new Map()),
  folders: [],
  ready: false,
  spycraft2: { gc: {} },
  i18n: { localize: text => text },
  settings: {
    register: (scope, key, config) => registered.set(`${scope}.${key}`, config),
    get: (scope, key) => {
      const id = `${scope}.${key}`;
      if (!registered.has(id)) throw new Error(`${id} is not registered`);
      return settings.has(id) ? structuredClone(settings.get(id)) : structuredClone(registered.get(id).default);
    },
    set: async (scope, key, value) => {
      settings.set(`${scope}.${key}`, structuredClone(value));
      return value;
    }
  },
  actors: { get: id => actors.get(id), [Symbol.iterator]: () => actors.values() },
  combats: [],
  combat: null
};
for (const key of ["usagePeriods", "usagePeriodReview", "gcActionDice"])
  game.settings.register("spycraft2", key, { default: {} });

const state = await import("../module/apps/gc/state.mjs");
state.registerGCSettings();
const mission = await import("../module/apps/gc/mission.mjs");
// Today's writers are named operations, run on this lead GC's client as in a world (spycraft2.mjs loads them).
await import("../module/apps/gc/missions/today-writes-ops.mjs");
const npc = await import("../module/apps/gc/npc-play.mjs");
const spend = await import("../module/apps/gc/spend.mjs");
const combat = await import("../module/apps/gc/combat.mjs");
const conflicts = await import("../module/apps/gc/conflicts.mjs");
const tables = await import("../module/apps/gc/tables.mjs");
const { consoleContext, consoleSections, registerGCConsoleTab, openGCConsole, liveLine } =
  await import("../module/apps/gc/console.mjs");
const { CONSOLE_ACTIONS, narrateDoneRolls } = await import("../module/apps/gc/console-actions.mjs");
const { initializeGCDice, gcDiceStatus } = await import("../module/services/gc-dice.mjs");
const { missionSettlementDefaults } = await import("../module/apps/gc/mission-defaults.mjs");

const agent = (id, level) =>
  makeActor(id, "agent", {
    level,
    reputation: 2,
    netWorth: 100000,
    actionDice: { value: 3, max: 3 },
    actionDieAwardSummary: { count: 1 },
    abilities: { int: { mod: 2 } },
    initiative: { total: 4 }
  });
const npcSystem = (overrides = {}) => ({
  npcType: "standard",
  npcProfile: { enabled: true, qualities: [], grades: {} },
  npcBuild: { xp: 37, skills: [{ key: "notice", bonus: 9 }] },
  competence: 4,
  damageSave: 6,
  damageSaveAdjust: 0,
  damageTrack: null,
  survivalStats: { resistances: {}, resistanceSources: [] },
  usagePeriods: {},
  disposition: { base: "neutral", toward: {} },
  abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { mod: k === "wis" ? 2 : 0 }])),
  initiative: { total: 3 },
  ...overrides
});
for (const [id, level] of [
  ["a1", 5],
  ["a2", 5],
  ["a3", 5],
  ["a4", 5]
])
  actors.set(id, agent(id, level));
const guard = makeActor("guard", "npc", npcSystem(), {
  name: "Guard",
  rollCheck: async (formula, data, options) => ({ formula, data, options })
});
const boss = makeActor(
  "boss",
  "npc",
  npcSystem({
    npcType: "special",
    npcProfile: { enabled: true, qualities: [{ id: "mastermind" }], grades: {} },
    npcBuild: { xp: 50, skills: [] }
  }),
  { name: "Boss" }
);
actors.set("guard", guard);
actors.set("boss", boss);
const lastMessage = () => messages.at(-1)?.content ?? "";

/** The mission in play's journal: the write path mirrors the record to its flag. */
const missionJournal = {
  id: "gcAppsMission",
  name: "Cold Open",
  folder: null,
  flags: { spycraft2: { mission: {} } },
  async update(change) {
    for (const [key, value] of Object.entries(change))
      if (key === "name") this.name = value;
      else if (key.endsWith("mission")) this.flags.spycraft2.mission = structuredClone(value);
    return this;
  }
};
game.journal.set(missionJournal.id, missionJournal);

test("mission record: a fixed Threat Level and the record's rows feed the XP defaults", async () => {
  assert.equal(state.missionThreatLevel(), null);
  assert.deepEqual(missionSettlementDefaults(), { baseXP: 0, threatLevel: null, triumph: false });
  // The record as the console's Start leaves it (Start's own tests are in test-missions-*): Caliber III, Threat Level
  // 4 raised by 2, four agents of level 5, one critical objective.
  await state.setMission({
    ...state.getMission(),
    name: "Cold Open",
    caliber: 3,
    threatAdjust: 2,
    dramaticScenes: 1,
    timeLimit: true,
    team: ["a1", "a2", "a3", "a4"],
    active: true,
    startedAt: Date.now(),
    threatLevel: 6,
    threatBase: 4,
    teamLevels: [5, 5, 5, 5],
    threatAdjustApplied: 2,
    objectives: [{ id: "obj1", name: "Steal the ledger", grade: 3, critical: true, complete: false, scenes: 1 }],
    // The mission in play is a journal's (the write path's envelope).
    missionId: missionJournal.id,
    rev: 1,
    pending: null
  });
  assert.equal(state.missionThreatLevel(), 6);
  await mission.recordAntagonist(guard);
  await mission.recordAntagonist(boss);
  const m = state.getMission();
  assert.deepEqual(
    m.antagonists.map(a => [a.name, a.xp, a.type]),
    [
      ["Guard", 37, "standard"],
      ["Boss", 50, "special"]
    ]
  );
  assert.equal(state.missionXP().total, 50, "only the time limit so far");
  assert.equal(state.missionXP({ planned: true }).total, 50 + 75 + 37 + 200);
  await state.setMission({
    ...m,
    objectives: m.objectives.map(row => ({ ...row, complete: true })),
    antagonists: m.antagonists.map((row, index) => (index === 1 ? { ...row, encountered: true } : row))
  });
  assert.equal(state.missionXP().total, 50 + 75 + 200);
  assert.deepEqual(missionSettlementDefaults(), { baseXP: 325, threatLevel: 6, triumph: false });
});

test("exposure infractions reduce standing at once; standing award pays the Caliber reward", async () => {
  answer({
    actor: "a1",
    infraction: "adhere-to-honor-code|0",
    currency: "reputation",
    preventing: false,
    honor: false
  });
  await mission.recordInfraction();
  assert.equal(actors.get("a1").system.reputation, 0);
  answer({ actor: "a1", infraction: "adhere-to-honor-code|1", currency: "reputation", preventing: true, honor: false });
  await mission.recordInfraction();
  assert.equal(actors.get("a1").system.reputation, -2);
  assert.match(lastMessage(), /Negative standing/);
  const rows = state.getMission().infractions;
  assert.ok(
    rows.every(row => row.id),
    "each row has its own id"
  );
  assert.ok(
    messages.findLast(message => message.flags?.spycraft2?.undo?.addedInfractions),
    "an Undo note"
  );
  answer({ currency: "reputation" });
  assert.equal(await mission.awardStanding(), 12, "Caliber III is 10, +2 for a Threat Level raised by 2");
  assert.equal(actors.get("a2").system.reputation, 14);
});

test("the standing award pays each agent once per mission; a correction pays again", async () => {
  assert.deepEqual(Object.keys(state.getMission().standingPaid), ["a1", "a2", "a3", "a4"]);
  answer({ currency: "reputation", again: false });
  assert.equal(await mission.awardStanding(), null, "nobody is unpaid");
  assert.equal(actors.get("a2").system.reputation, 14);
  const record = state.getMission().standingPaid;
  delete record.a3;
  delete record.a4;
  await state.updateMission({ standingPaid: record });
  answer({ currency: "reputation", again: false });
  await mission.awardStanding();
  assert.equal(actors.get("a2").system.reputation, 14, "paid agents are skipped on a retry");
  assert.equal(actors.get("a3").system.reputation, 26);
  assert.match(lastMessage(), /awarded: a3 \(Reputation \+12\), a4 \(Reputation \+12\)\./);
  answer({ currency: "reputation", again: true });
  await mission.awardStanding();
  assert.equal(actors.get("a2").system.reputation, 26, "the correction pays everyone");
  const paidNote = messages.findLast(message => message.flags?.spycraft2?.undo?.standingPaid)?.flags.spycraft2.undo;
  assert.equal(paidNote.standingPaid.period, state.missionEpoch(), "Undo is tied to the mission that paid");
  assert.ok(paidNote.standingPaid.marks.a2, "the earlier marks are kept for Undo");
  for (const id of ["a2", "a3", "a4"]) await actors.get(id).update({ "system.reputation": 14 });
});

test("mission teams exclude agent-built companions and an invalid explicit list never substitutes unlisted PCs", () => {
  const companion = makeActor("team-companion", "agent", { level: 10, companionOf: { ownerUuid: "Actor.a1" } });
  actors.set(companion.id, companion);
  try {
    assert.equal(
      state.teamActors({ team: [] }).some(a => a.id === companion.id),
      false
    );
    assert.deepEqual(state.teamActors({ team: [companion.id] }), []);
    assert.deepEqual(state.teamActors({ team: ["missing"] }), []);
    assert.deepEqual(
      state.teamActors({ team: ["a1", companion.id] }).map(a => a.id),
      ["a1"]
    );
  } finally {
    actors.delete(companion.id);
  }
});

test("Hybrid standing pays each affiliation's currency and conflicting Faction selections stop the whole payout", async () => {
  const savedMission = structuredClone(state.getMission()),
    savedCampaign = structuredClone(state.getCampaign());
  const a = actors.get("a1"),
    b = actors.get("a2");
  const before = [structuredClone(a.system), structuredClone(b.system)];
  try {
    await state.setCampaign({ qualities: ["hybrid"] });
    await state.setMission({ ...savedMission, team: [a.id, b.id], standingPaid: {} });
    Object.assign(a.system, { affiliationType: "faction", reputation: 0, netWorth: 0 });
    Object.assign(b.system, { affiliationType: "freelance", reputation: 0, netWorth: 0 });
    answer({ currency: "automatic" });
    await mission.awardStanding();
    assert.ok(a.system.reputation > 0);
    assert.equal(a.system.netWorth, 0);
    assert.ok(b.system.netWorth > 0);
    assert.equal(b.system.reputation, 0);
    assert.equal(state.getMission().standingPaid[a.id].currency, "reputation");
    assert.equal(state.getMission().standingPaid[b.id].currency, "netWorth");
    const freelancerMoney = b.system.netWorth;
    answer({
      actor: b.id,
      infraction: "adhere-to-honor-code|0",
      currency: "reputation",
      preventing: false,
      honor: false
    });
    await mission.recordInfraction();
    assert.ok(b.system.netWorth < freelancerMoney, "Exposure uses the same affiliation policy");
    assert.equal(b.system.reputation, 0);
    await state.setCampaign({ qualities: ["faction"] });
    await state.updateMission({ standingPaid: {} });
    const aRep = a.system.reputation;
    answer({ currency: "automatic" });
    assert.equal(await mission.awardStanding(), false);
    assert.equal(a.system.reputation, aRep, "All affiliations are checked before paying anyone");
    assert.deepEqual(state.getMission().standingPaid, {});
    assert.match(warnings.at(-1), /requires Faction/);
    b.system.affiliationType = "faction";
    await state.setCampaign({ qualities: ["faction", "freelance"] });
    answer({ currency: "automatic" });
    assert.equal(await mission.awardStanding(), false);
    assert.match(warnings.at(-1), /conflicting affiliation/);
  } finally {
    a.system = before[0];
    b.system = before[1];
    await state.setCampaign(savedCampaign);
    await state.setMission(savedMission);
  }
});

test("an ended mission keeps its settlement figures; a new run starts from a cleared record", async () => {
  // Ended as the console's End leaves it (End's own tests are in test-missions-*): the figures are kept with it.
  const running = state.getMission();
  await state.setMission({
    ...running,
    active: false,
    ended: true,
    settlementFigures: { baseXP: 325, threatLevel: 6, triumph: false }
  });
  assert.deepEqual(
    missionSettlementDefaults(),
    { baseXP: 325, threatLevel: 6, triumph: false },
    "settlement still has the totals"
  );
  // A season quality added later does not move them.
  const season = game.settings.get("spycraft2", "campaign");
  await game.settings.set("spycraft2", "campaign", {
    ...season,
    qualities: [...(season?.qualities ?? []), "cakewalk"]
  });
  assert.equal(missionSettlementDefaults().baseXP, 325);
  const kept = state.getMission().settlementFigures;
  await state.updateMission({ settlementFigures: null });
  assert.notEqual(missionSettlementDefaults().baseXP, 325, "without the kept figures the quality would count");
  await state.updateMission({ settlementFigures: kept });
  await game.settings.set("spycraft2", "campaign", season);
  // A record ended by an older version (no ended mark) reads as ended: inactive with a fixed Threat Level.
  const stored = { ...state.getMission() };
  delete stored.ended;
  await game.settings.set("spycraft2", "mission", stored);
  assert.equal(state.getMission().ended, true);
  // The next run, as Start leaves it: the last run's infractions, scenes and payout cleared; the rest kept.
  await state.setMission({
    ...state.getMission(),
    active: true,
    ended: false,
    settlementFigures: null,
    infractions: [],
    scenesPlayed: 0,
    standingPaid: {}
  });
  const m = state.getMission();
  assert.deepEqual(
    [m.active, m.ended, m.objectives[0].complete, m.antagonists[1].encountered],
    [true, false, true, true]
  );
});

test("dice that could not be taken at 0 are not handed back when the change goes", async () => {
  const a1 = actors.get("a1"),
    kept = { value: a1.system.actionDice.value, flag: a1.flags.spycraft2?.sessionDiceAdjusted };
  a1.system.actionDice.value = 1;
  a1.flags.spycraft2 ??= {};
  delete a1.flags.spycraft2.sessionDiceAdjusted;
  await state.setCampaign({ qualities: ["bleak"] });
  await mission.applySessionDiceAdjustments({ quiet: true });
  assert.equal(a1.system.actionDice.value, 0);
  assert.deepEqual(a1.flags.spycraft2.sessionDiceAdjusted, { session: "initial", change: -2, applied: -1 });
  await state.setCampaign({ qualities: [] });
  await mission.applySessionDiceAdjustments({ quiet: true });
  assert.equal(a1.system.actionDice.value, 1, "only the one die really taken comes back");
  // A wrong adjustment is undone from its note: the dice and the adjusted mark go back, so it can run again (U5).
  delete a1.flags.spycraft2.sessionDiceAdjusted;
  await state.setCampaign({ qualities: ["bleak"] });
  await mission.applySessionDiceAdjustments({ quiet: true });
  assert.equal(a1.system.actionDice.value, 0);
  const note = messages.findLast(message => message.flags?.spycraft2?.undo);
  assert.equal(note.flags.spycraft2.undo.label, "Starting action dice adjusted");
  const { applyUndo } = await import("../module/apps/undo.mjs");
  await applyUndo({ id: "dice-undo", author: game.user, flags: structuredClone(note.flags), update: async () => null });
  assert.equal(a1.system.actionDice.value, 1);
  assert.equal(a1.flags.spycraft2.sessionDiceAdjusted, undefined);
  await state.setCampaign({ qualities: [] });
  a1.system.actionDice.value = kept.value;
  if (kept.flag) a1.flags.spycraft2.sessionDiceAdjusted = kept.flag;
  else delete a1.flags.spycraft2.sessionDiceAdjusted;
});

test("an agent whose dice convert gains or loses the converted number (Fortune Favors the Bold)", async () => {
  const a1 = actors.get("a1"),
    kept = {
      value: a1.system.actionDice.value,
      max: a1.system.actionDice.max,
      flag: a1.flags.spycraft2?.sessionDiceAdjusted
    };
  Object.assign(a1.system.actionDice, { value: 6, max: 6, gainMultiplier: 2 });
  a1.flags.spycraft2 ??= {};
  delete a1.flags.spycraft2.sessionDiceAdjusted;
  await state.setCampaign({ qualities: ["bleak"] });
  await mission.applySessionDiceAdjustments({ quiet: true });
  assert.equal(a1.system.actionDice.value, 2, "two d6 for each die Bleak takes");
  await state.setCampaign({ qualities: [] });
  await mission.applySessionDiceAdjustments({ quiet: true });
  delete a1.system.actionDice.gainMultiplier;
  Object.assign(a1.system.actionDice, { value: kept.value, max: kept.max });
  if (kept.flag) a1.flags.spycraft2.sessionDiceAdjusted = kept.flag;
  else delete a1.flags.spycraft2.sessionDiceAdjusted;
});

test("starting-dice adjustments apply once per session", async () => {
  await state.setCampaign({ qualities: ["bleak"] });
  await mission.applySessionDiceAdjustments();
  assert.equal(actors.get("a1").system.actionDice.value, 1);
  await mission.applySessionDiceAdjustments();
  assert.equal(actors.get("a1").system.actionDice.value, 1);
  await state.setCampaign({ qualities: [] });
});

test("a change that arrives after the first adjustment gives only the difference", async () => {
  const a1 = actors.get("a1");
  assert.deepEqual(a1.flags.spycraft2.sessionDiceAdjusted, { session: "initial", change: -2, applied: -2 });
  await mission.applySessionDiceAdjustments();
  assert.equal(a1.system.actionDice.value, 3, "the quality is gone, so its 2 dice come back");
  assert.equal(a1.flags.spycraft2.sessionDiceAdjusted.change, 0);
  a1.flags.spycraft2.sessionDiceAdjusted = "initial";
  await state.setCampaign({ qualities: ["bleak"] });
  await mission.applySessionDiceAdjustments();
  assert.equal(a1.system.actionDice.value, 3, "a flag from an older version counts as already adjusted");
  await state.setCampaign({ qualities: [] });
  for (const id of ["a1", "a2", "a3", "a4"]) {
    actors.get(id).flags.spycraft2.sessionDiceAdjusted = undefined;
    await actors.get(id).update({ "system.actionDice.value": 3 });
  }
});

test("NPC skill check uses Competence or the skilled bonus plus the attribute", async () => {
  answer({ key: "notice", ability: "", modifier: 1, error: 1, secret: false });
  let roll = await npc.rollNpcSkill(guard);
  assert.equal(roll.data.total, 9 + 2 + 1);
  assert.equal(roll.options.cap, 40);
  answer({ key: "athletics", ability: "", modifier: 0, error: 1, secret: true });
  roll = await npc.rollNpcSkill(guard);
  assert.equal(roll.data.total, 4);
  assert.equal(roll.options.cap, 30);
  assert.equal(roll.options.rollMode, "blindroll");
});

test("NPC ordinary Grapple records proficiency time, error and Size without inventing an attack penalty", async () => {
  const base = { key: "athletics/grapple", ability: "str", grappleContextConfirmed: true, grappleSizeDifference: 0 };
  const trained = await npc.rollNpcSkill(guard, { ...base, grappleProficient: true });
  const untrained = await npc.rollNpcSkill(guard, { ...base, grappleProficient: false, grappleSizeDifference: 2 });
  assert.equal(untrained.options.error, trained.options.error + 2);
  assert.equal(untrained.data.total, trained.data.total + 8);
  assert.equal(untrained.options.grappleFeats.proficiency.fullActions, 2);
  assert.equal(untrained.options.npcSkillContext.restraint.proficient, false);
  assert.equal(untrained.options.restraintEscape, null);
  assert.equal(untrained.options.skillTiming.multiplier, 1);
  assert.equal(untrained.options.skillTiming.policy, "additive-one-reduction");
});

test("NPC named Grapple applies second-hold, Mute, conversion and armor penalties with logged evidence", async () => {
  const oldArmor = guard.system.armor;
  guard.system.armor = { check: -3 };
  const roll = await npc.rollNpcSkill(guard, {
    key: "athletics/grapple",
    grappleProficient: true,
    grappleContextConfirmed: true,
    grappleSizeDifference: 0,
    ability: "str",
    grappleHoldingTwo: true,
    grappleSecondOpponent: true,
    grappleMuting: true,
    grappleDamageConversion: true
  });
  assert.equal(roll.data.total, 4 - 4 - 2 - 4 - 3);
  assert.equal(roll.options.grappleFeats.second, true);
  assert.equal(roll.options.grappleFeats.conversion.attackPenalty, -4);
  const general = await npc.rollNpcSkill(guard, { key: "athletics", ability: "str", grappleHoldingTwo: true });
  assert.equal(
    general.data.total,
    0,
    "all Athletics checks take the holding-two penalty, without guessing unnamed armor tags"
  );
  assert.ok(roll.options.breakdown.some(row => row.label === "Armor/encumbrance check penalty" && row.value === -3));
  guard.system.armor.check = -4;
  assert.throws(() => roll.options.validateSkillContext(), /armor or encumbrance changed/);
  guard.system.armor = oldArmor;
});

test("NPC named Vision checks use armor penalties and Omni-Competent halves each grapple penalty separately", async () => {
  const armor = guard.system.armor,
    effects = guard.system.campaignEffects;
  const check = SPYCRAFT.skills.notice.checks.find(c => c.tags.includes("Vision"));
  assert.ok(check);
  guard.system.armor = { visionCheck: -3, check: -3 };
  const vision = await npc.rollNpcSkill(guard, { key: `notice/${check.id}`, ability: "wis" });
  assert.equal(vision.data.total, 9 + 2 - 3);
  guard.system.campaignEffects = { ...effects, skillPenaltyDivisor: 2 };
  const grapple = await npc.rollNpcSkill(guard, {
    key: "athletics/grapple",
    grappleProficient: true,
    grappleContextConfirmed: true,
    grappleSizeDifference: 0,
    ability: "str",
    grappleHoldingTwo: true,
    grappleMuting: true,
    grappleDamageConversion: true
  });
  assert.equal(grapple.data.total, 4 - 2 - 1 - 2 - 1);
  guard.system.armor = armor;
  guard.system.campaignEffects = effects;
});

test("NPC passive checks keep blind visibility and deny action dice; active campaign conversion records the new category", async () => {
  const effects = guard.system.campaignEffects;
  guard.system.campaignEffects = {};
  const check = SPYCRAFT.skills.notice.checks.find(c => c.mode.includes("Passive"));
  assert.ok(check);
  const passive = await npc.rollNpcSkill(guard, { key: `notice/${check.id}`, ability: "wis", secret: true });
  assert.equal(passive.options.rollMode, "blindroll");
  assert.equal(passive.options.actionDiceAllowed, false);
  assert.match(passive.options.npcSkillContext.mode, /Passive/);
  game.user.isGM = false;
  await assert.rejects(npc.rollNpcSkill(guard, { key: `notice/${check.id}`, ability: "wis" }), /GC rolls/);
  game.user.isGM = true;
  guard.system.campaignEffects = { activeSkillChecks: 1 };
  const active = await npc.rollNpcSkill(guard, { key: `notice/${check.id}`, ability: "wis" });
  assert.equal(active.options.rollMode, undefined);
  assert.equal(active.options.actionDiceAllowed, true);
  assert.equal(active.options.npcSkillContext.mode, "Active");
  assert.throws(() => passive.options.validateSkillContext(), /category, conditions/);
  guard.system.campaignEffects = effects;
});

test("NPC incapacity guards refuse before the roll and an escape keeps proficiency, Size and original source evidence", async () => {
  const context = guard.system.conditionContext,
    statuses = guard.statuses,
    effects = guard.effects;
  guard.system.conditionContext = { unconscious: true };
  await assert.rejects(
    npc.rollNpcSkill(guard, {
      key: "athletics/grapple",
      grappleProficient: true,
      grappleContextConfirmed: true,
      grappleSizeDifference: 0,
      ability: "str"
    }),
    /Unconscious/
  );
  guard.system.conditionContext = { held: true };
  await assert.rejects(
    npc.rollNpcSkill(guard, {
      key: "athletics/grapple",
      grappleProficient: true,
      grappleContextConfirmed: true,
      grappleSizeDifference: 0,
      ability: "str"
    }),
    /Held/
  );
  guard.statuses = new Set(["held"]);
  guard.effects = [{ id: "hold", statuses: new Set(["held"]), active: true }];
  const roll = await npc.rollNpcSkill(guard, {
    key: "athletics/restraint-escape",
    ability: "str",
    grappleProficient: "false",
    grappleSizeDifference: "1",
    grappleContextConfirmed: true
  });
  assert.equal(roll.data.total, 8);
  assert.equal(roll.options.error, 3);
  assert.equal(roll.options.restraintEscape.fullActions, 2);
  assert.equal(roll.options.restraintEscape.sourceSnapshot.sources[0].id, "hold");
  guard.statuses.clear();
  assert.throws(() => roll.options.validateSkillContext(), /grapple sources changed/);
  guard.statuses = statuses;
  guard.effects = effects;
  guard.system.conditionContext = context;
});

test("NPC tagged sense checks apply blindness to their modifier and cap, and refuse tasks requiring sight", async () => {
  const context = guard.system.conditionContext;
  guard.system.conditionContext = { blinded: true };
  const named = SPYCRAFT.skills.notice.checks.find(c => c.tags.includes("Vision"));
  const result = await npc.rollNpcSkill(guard, { key: `notice/${named.id}`, ability: "wis" });
  assert.equal(result.data.total, 9 + 2 - 8);
  assert.equal(result.options.cap, 20);
  assert.equal(result.options.sensoryConditions.blinded, true);
  await assert.rejects(
    npc.rollNpcSkill(guard, { key: `notice/${named.id}`, ability: "wis", requiresEyesight: true }),
    /requires eyesight/
  );
  guard.system.conditionContext = context;
});

test("the GC boost API refuses passive and fixed-result NPC cards before payment or RNG", async () => {
  const { gcBoostable, gcBoostCard } = await import("../module/apps/gc/npc-card-dice.mjs"),
    base = { rawTotal: 20, checkMethod: "roll", actionDiceAllowed: true };
  assert.equal(gcBoostable(base), true);
  for (const patch of [{ actionDiceAllowed: false }, { checkMethod: "take10" }, { checkMethod: "take20" }]) {
    const before = structuredClone([...settings]),
      queued = diceQueue.length;
    const message = {
      flags: { spycraft2: { ...base, ...patch } },
      update: () => {
        throw Error("Blocked boost must not update the card");
      }
    };
    assert.equal(gcBoostable(message.flags.spycraft2), false);
    assert.equal(await gcBoostCard(message, guard), null);
    assert.equal(diceQueue.length, queued);
    assert.deepEqual([...settings], before);
  }
});
test("a GC boost refreshes an NPC miss against its Defense and preserves a declined error", async () => {
  const { gcBoostCard } = await import("../module/apps/gc/npc-card-dice.mjs");
  const { ActorOutcomes } = await import("../module/documents/actor/outcomes.mjs");
  await import("../module/apps/actor-prompts/index.mjs");
  const previous = {
    confirm: guard.confirmCheckOutcome,
    sync: guard.syncRollErrorEffect,
    fromUuidSync: globalThis.fromUuidSync
  };
  globalThis.fromUuidSync = uuid => (uuid === guard.uuid ? guard : null);
  const pool = settings.get("spycraft2.gcActionDice"),
    queuedDice = [...diceQueue];
  await initializeGCDice({ playersPresent: 2, caliber: 1, replaceExisting: true });
  guard.confirmCheckOutcome = ActorOutcomes(class {}).prototype.confirmCheckOutcome;
  guard.syncRollErrorEffect = async () => null;
  const message = {
    id: "gc-boost-miss",
    uuid: "ChatMessage.gc-boost-miss",
    flags: {
      spycraft2: {
        actorUuid: guard.uuid,
        checkKind: "attack",
        rawTotal: 12,
        effectiveTotal: 12,
        naturalDie: 1,
        error: 1,
        errorConfirmed: true,
        errorActivationDeclined: true,
        successConfirmed: false,
        attackResolution: { targetUuid: "", defense: 14, total: 12, hit: false, hits: 0, margin: -2 }
      }
    },
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.split(".");
        let at = this;
        for (const key of keys.slice(0, -1)) at = at[key] ??= {};
        at[keys.at(-1)] = structuredClone(value);
      }
    }
  };
  const before = gcDiceStatus().value;
  const { checkFlavor } = await import("../module/rules/outcomes.mjs");
  assert.doesNotMatch(
    checkFlavor(message.flags.spycraft2),
    /spycraft2-error/,
    "redrawing a still-failed result does not revive its declined error banner"
  );
  dice(3);
  try {
    await gcBoostCard(message, guard);
    assert.equal(gcDiceStatus().value, before - 1);
    assert.equal(message.flags.spycraft2.attackResolution.hit, true);
    assert.equal(message.flags.spycraft2.attackResolution.margin, 1);
    assert.equal(message.flags.spycraft2.attackResolution.total, 15);
    assert.equal(message.flags.spycraft2.successConfirmed, true);
    assert.equal(message.flags.spycraft2.errorActivationDeclined, true);
    assert.doesNotMatch(message.flavor, /Miss|spycraft2-error/);
  } finally {
    guard.confirmCheckOutcome = previous.confirm;
    guard.syncRollErrorEffect = previous.sync;
    globalThis.fromUuidSync = previous.fromUuidSync;
    if (pool === undefined) settings.delete("spycraft2.gcActionDice");
    else settings.set("spycraft2.gcActionDice", pool);
    diceQueue = queuedDice;
  }
});

test("Comedy of Errors widens an NPC's error range on its lowest attribute (p.406)", async () => {
  const abilities = guard.system.abilities;
  guard.system.abilities = Object.fromEntries(
    Object.entries(abilities).map(([key, value]) => [key, { ...value, value: key === "wis" ? 8 : 14 }])
  );
  await state.setCampaign({ qualities: ["comedy-of-errors"] });
  try {
    answer({ key: "notice", ability: "wis", modifier: 0, error: 1, secret: false });
    assert.equal((await npc.rollNpcSkill(guard)).options.error, 3);
    answer({ key: "notice", ability: "int", modifier: 0, error: 1, secret: false });
    assert.equal((await npc.rollNpcSkill(guard)).options.error, 1);
  } finally {
    guard.system.abilities = abilities;
    await state.setCampaign({ qualities: [] });
  }
});

test("an NPC skill check is posted as the named check, with that check's own error range (p.88)", async () => {
  answer({ skillCheck: "medicine:surgery", ability: "", modifier: 0, error: "", secret: false });
  let roll = await npc.rollNpcSkill(guard);
  assert.equal(roll.options.checkKind, "skill");
  assert.equal(roll.options.skillKey, "medicine");
  assert.equal(roll.options.checkId, "surgery");
  assert.equal(roll.options.error, 4);
  // The sheet's quick roll names only the skill: its first check, at that check's error range.
  roll = await npc.rollNpcSkill(guard, { key: "acrobatics", ability: "", modifier: 0 });
  assert.equal(roll.options.checkId, "balance");
  assert.equal(roll.options.error, 1);
  roll = await npc.rollNpcSkill(guard, { key: "acrobatics", check: "falling", ability: "", modifier: 0 });
  assert.equal(roll.options.error, 3);
  // A typed error range still wins.
  roll = await npc.rollNpcSkill(guard, { key: "medicine", check: "surgery", modifier: 0, error: 2 });
  assert.equal(roll.options.error, 2);
});

test("an NPC's conditions and Size reach its skill checks, halved under Omni-Competent (pp.340–342, 349, 408)", async () => {
  const system = guard.system;
  try {
    system.conditionContext = { sickened: true };
    let roll = await npc.rollNpcSkill(guard, { key: "notice", check: "awareness", modifier: 0 });
    assert.equal(roll.data.total, 9 + 2 - 2);
    system.conditionContext = {};
    system.sizeHideModifier = -4;
    roll = await npc.rollNpcSkill(guard, { key: "blend", check: "stealth", ability: "dex", modifier: 0 });
    assert.equal(roll.data.total, 4 - 4);
    roll = await npc.rollNpcSkill(guard, { key: "sneak", check: "hide", ability: "dex", modifier: 0 });
    assert.equal(roll.data.total, 4 - 4);
    delete system.sizeHideModifier;
    await state.setCampaign({ qualities: ["omni-competent"] });
    roll = await npc.rollNpcSkill(guard, { key: "notice", check: "awareness", modifier: -4 });
    assert.equal(roll.data.total, 9 + 2 - 2);
  } finally {
    delete system.conditionContext;
    delete system.sizeHideModifier;
    await state.setCampaign({ qualities: [] });
  }
});

test("Paranoid gives a special NPC its surprise bonus on a Hide check (p.408)", async () => {
  const kept = guard.system.npcType;
  guard.system.npcType = "special";
  await state.setCampaign({ qualities: ["paranoid"] });
  try {
    const roll = await npc.rollNpcSkill(guard, { key: "sneak", check: "hide", ability: "dex", surprise: true });
    assert.equal(roll.data.total, 4 + 4);
    const plain = await npc.rollNpcSkill(guard, { key: "sneak", check: "hide", ability: "dex" });
    assert.equal(plain.data.total, 4);
  } finally {
    guard.system.npcType = kept;
    await state.setCampaign({ qualities: [] });
  }
});

test("Omni-Competent halves Paranoid's persuasion penalty on an NPC check (p.408)", async () => {
  await state.setCampaign({ qualities: ["paranoid"] });
  try {
    let roll = await npc.rollNpcSkill(guard, { key: "notice", check: "awareness", paranoidPersuasion: true });
    assert.equal(roll.data.total, 9 + 2 - 4);
    await state.setCampaign({ qualities: ["paranoid", "omni-competent"] });
    roll = await npc.rollNpcSkill(guard, { key: "notice", check: "awareness", paranoidPersuasion: true });
    assert.equal(roll.data.total, 9 + 2 - 2);
  } finally {
    await state.setCampaign({ qualities: [] });
  }
});

test("an animal's trained qualities steady its Morale, and a check off its list warns (p.445)", async () => {
  const system = guard.system,
    kept = { type: system.npcType, effects: system.qualityEffects };
  system.npcType = "animal";
  system.qualityEffects = { skillOptions: [], trainedQualities: 2 };
  try {
    const roll = await npc.rollNpcSkill(guard, { key: "resolve", check: "morale", modifier: 0, riderCharisma: 2 });
    assert.equal(roll.data.total, 4 + 2 + 2);
    assert.equal(roll.options.error, 0);
    assert.equal(roll.options.cap, npc.npcSkillPlan(guard, "resolve").cap + 4);
    system.qualityEffects = { skillOptions: [], trainedQualities: 1 };
    const one = await npc.rollNpcSkill(guard, { key: "resolve", check: "morale", modifier: 0, riderCharisma: 2 });
    assert.equal(one.options.error, 1);
    assert.equal(one.options.cap, npc.npcSkillPlan(guard, "resolve").cap);
    const before = warnings.length;
    await npc.rollNpcSkill(guard, { key: "medicine", check: "surgery" });
    assert.match(warnings.at(-1), /Review this animal/);
    await npc.rollNpcSkill(guard, { key: "athletics", check: "swim" });
    assert.equal(warnings.length, before + 1);
  } finally {
    system.npcType = kept.type;
    system.qualityEffects = kept.effects;
  }
});

test("standard NPC Damage saves accumulate, kill and reset; special NPCs are refused", async () => {
  dice(12);
  let result = await npc.npcDamageSave(guard, { damage: 8, kind: "lethal" });
  assert.deepEqual([result.dc, result.failed, guard.system.damageTrack.accumulated], [14, false, 8]);
  const combatant = (actor, defeated = false) => ({
      actor,
      defeated,
      flags: {},
      async update(change) {
        if ("defeated" in change) this.defeated = change.defeated;
        if (change["flags.spycraft2.defeatedByDamageSave"]) this.flags.spycraft2 = { defeatedByDamageSave: true };
        if ("flags.spycraft2.-=defeatedByDamageSave" in change) delete this.flags.spycraft2?.defeatedByDamageSave;
      }
    }),
    saved = combatant(guard),
    byHand = combatant(guard, true),
    keptCombats = game.combats;
  game.combats = [{ combatants: [saved] }, { combatants: [byHand] }];
  try {
    dice(3);
    result = await npc.npcDamageSave(guard, { damage: 10, kind: "lethal" });
    assert.deepEqual([result.dc, result.state], [19, "dead"]);
    assert.ok(guard.statuses.has("dead"));
    assert.equal(saved.defeated, true);
    assert.equal(await npc.npcDamageSave(guard, { damage: 1, kind: "lethal" }), false);
    assert.match(warnings.at(-1), /already dead/);
    await npc.resetDamageTrack(guard);
    assert.equal(guard.system.damageTrack.state, "active");
    assert.ok(!guard.statuses.has("dead"));
    // Reset clears the defeat the save set, and leaves the one marked by hand.
    assert.deepEqual([saved.defeated, byHand.defeated], [false, true]);
  } finally {
    game.combats = keptCombats;
  }
  await npc.npcDamageSave(boss, { damage: 5, kind: "lethal" });
  assert.match(warnings.at(-1), /Special NPCs/);
});

test("standard NPC damage validates before dice and fully resisted critical subdual/stress rolls no save", async () => {
  const target = makeActor(
    "resistant-guard",
    "npc",
    npcSystem({ survivalStats: { resistances: { stress: 8, subdual: 8 }, resistanceSources: [] } })
  );
  const before = diceQueue.length;
  for (const patch of [
    { damage: 0 },
    { damage: 1.5 },
    { kind: "unknown" },
    { bonus: 0.5 },
    { criticalDice: -1 },
    { blast: "yes" }
  ])
    assert.equal(await npc.npcDamageSave(target, { damage: 6, kind: "lethal", ...patch }), false);
  for (const kind of ["stress", "subdual"]) {
    const result = await npc.npcDamageSave(target, { damage: 6, kind, criticalDice: 2 });
    assert.equal(result.damage, 0);
    assert.equal(result.prevented, true);
    assert.equal(target.system.damageTrack, null);
  }
  assert.equal(diceQueue.length, before);
});

test("standard NPC stress applies campaign adjustment once and resistance afterward", async () => {
  for (const already of [false, true]) {
    const target = makeActor(
      `campaign-resistant-${already}`,
      "npc",
      npcSystem({
        campaignEffects: { stressDamageMultipliers: [0.5], stressDamageMinimum: 1 },
        survivalStats: { resistances: { stress: 2 }, resistanceSources: [] }
      })
    );
    dice(12);
    const result = await npc.npcDamageSave(target, {
      damage: already ? 3 : 7,
      kind: "stress",
      campaignStressAdjusted: already
    });
    assert.equal(result.damage, 1);
    assert.equal(target.system.damageTrack.accumulated, 1);
  }
});

test("GC action dice: die type, cost, dramatic scene, promotion and healing", async () => {
  await initializeGCDice({ playersPresent: 4, caliber: 3 });
  assert.equal(gcDiceStatus().value, 10);
  dice(4, 2);
  let result = await spend.spendGCDice({ id: "boostRoll", actor: guard });
  assert.deepEqual([result.die.faces, result.die.total], [4, 6]);
  assert.equal(gcDiceStatus().value, 9);
  await spend.spendGCDice({ id: "activateThreat", actor: guard, checkKind: "attack" });
  assert.match(warnings.at(-1), /treacherous/);
  assert.equal(gcDiceStatus().value, 9);
  dice(7);
  result = await spend.spendGCDice({ id: "boostRoll", actor: boss });
  assert.equal(result.die.faces, 10);
  await spend.spendGCDice({ id: "promote", actor: guard });
  assert.equal(gcDiceStatus().value, 6);
  assert.ok(npc.npcIsSpecial(guard), "promoted for the current mission");
  const promotedRow = () =>
    state.getMission().antagonists.find(entry => entry.uuid === guard.uuid || entry.typeKey === guard.uuid);
  assert.deepEqual([promotedRow().promoted, promotedRow().scenes], [true, 1], "its XP is counted per scene");
  const promoteNote = messages.findLast(message => message.flags?.spycraft2?.undo)?.flags.spycraft2.undo;
  assert.equal(promoteNote.antagonist.id, promotedRow().id, "the Undo note can put the antagonist row back");
  assert.equal(promotedRow().encountered, true, "a promoted NPC is in play, so it has been faced");
  assert.notEqual(promoteNote.antagonist.entry?.promoted, true);
  assert.equal(promoteNote.antagonist.period, state.missionEpoch());
  {
    // Undone after a later run of the mission has begun: the row that run keeps is left alone.
    const { applyUndo } = await import("../module/apps/undo.mjs");
    const periods = game.settings.get("spycraft2", "usagePeriods"),
      rowsBefore = structuredClone(state.getMission().antagonists);
    await game.settings.set("spycraft2", "usagePeriods", { ...periods, mission: "a-later-run" });
    const stale = structuredClone({ ...promoteNote, entries: [], gcDice: 0 });
    await applyUndo({
      id: "stale-promotion",
      author: game.user,
      flags: { spycraft2: { undo: stale } },
      update: async () => null
    });
    assert.deepEqual(state.getMission().antagonists, rowsBefore);
    assert.match(warnings.at(-1), /later mission has begun/);
    await game.settings.set("spycraft2", "usagePeriods", periods);
  }
  await guard.update({ "system.promotion": null });
  await npc.npcDamageSave(guard, { damage: 9, kind: "lethal" }).catch(() => {});
  await spend.spendGCDice({ id: "dramaticScene" });
  assert.equal(state.isDramaticScene(), true);
  assert.equal(gcDiceStatus().value, 2);
  await spend.spendGCDice({ id: "saveNpc", actor: boss });
  assert.match(warnings.at(-1), /dramatic scene cannot be saved/);
  dice(1, 12, 5);
  result = await spend.spendGCDice({ id: "boostDC", actor: boss, skillKey: "notice", baseDC: 15 });
  assert.deepEqual(result.dice, [[1, 12, 5]], "dramatic scene: a natural 1 explodes too");
  assert.equal(result.state, "ready", "the declared DC waits for its matching check");
  await spend.spendGCDice({ id: "saveNpc", actor: boss, fromCapture: true });
  assert.match(warnings.at(-1), /costs 2 action dice; the GC has 1/);
  await spend.setDramaticScene(false);
  assert.equal(state.isDramaticScene(), false);
});

test("a GC spend heals a special NPC's vitality or 2 wounds on the sheet, under the spend's Undo (U9)", async () => {
  await initializeGCDice({ playersPresent: 4, caliber: 3, replaceExisting: true });
  const kept = { vitality: boss.system.vitality, wounds: boss.system.wounds };
  boss.system.vitality = { value: 5, max: 30 };
  boss.system.wounds = { value: 9, max: 10 };
  dice(6);
  await spend.spendGCDice({ id: "healNpc", actor: boss });
  assert.equal(boss.system.vitality.value, 11, "vitality equal to the die by default");
  const note = messages.findLast(message => message.flags?.spycraft2?.undo).flags.spycraft2.undo;
  assert.ok(note.entries[0].restore.some(([path, value]) => path === "system.vitality.value" && value === 5));
  dice(3);
  await spend.spendGCDice({ id: "healNpc", actor: boss, healAs: "wounds" });
  assert.equal(boss.system.wounds.value, 10, "2 wounds, never past the maximum");
  assert.equal(boss.system.vitality.value, 11);
  Object.assign(boss.system, kept);
});

const makeCombat = list => {
  const combatants = new Map();
  const fight = {
    id: "c1",
    round: 1,
    started: true,
    turn: 0,
    flags: {},
    combatants: {
      get: id => combatants.get(id),
      set: (id, combatant) => combatants.set(id, combatant),
      delete: id => combatants.delete(id),
      find: fn => [...combatants.values()].find(fn),
      filter: fn => [...combatants.values()].filter(fn),
      [Symbol.iterator]: () => combatants.values()
    },
    get turns() {
      return [...combatants.values()].sort((a, b) => (b.initiative ?? -99) - (a.initiative ?? -99));
    },
    get combatant() {
      return this.turns[this.turn ?? 0];
    },
    async update(change) {
      for (const [path, value] of Object.entries(change)) {
        const keys = path.split(".");
        let target = this;
        for (const key of keys.slice(0, -1)) target = target[key] ??= {};
        target[keys.at(-1)] = value;
      }
    },
    setupTurns() {}
  };
  for (const [id, actor, initiative, playerOwned] of list) {
    const c = makeActor(id, "combatant", null, {
      name: actor.name,
      actor,
      initiative,
      parent: fight,
      hasPlayerOwner: playerOwned,
      actorId: actor.id
    });
    delete c.system;
    combatants.set(id, c);
  }
  return fight;
};

test("Console placement opens beside the sidebar and repairs a position saved on a larger screen", async () => {
  const { consoleWindowPosition } = await import("../module/apps/gc/console-view.mjs");
  const viewport = { width: 1366, height: 768 };
  const fresh = consoleWindowPosition(viewport, {}, 1066);
  assert.equal(fresh.left + fresh.width, 1058);
  assert.ok(fresh.top + fresh.height <= viewport.height);
  const moved = consoleWindowPosition(viewport, { left: 2400, top: 1400, width: 640, height: 1000 }, 1066);
  assert.ok(moved.left + moved.width <= viewport.width);
  assert.ok(moved.top + moved.height <= viewport.height);
  assert.deepEqual(consoleWindowPosition(viewport, { left: 40, top: 50, width: 480, height: 600 }, 1066), {
    left: 40,
    top: 50,
    width: 480,
    height: 600
  });
});

test("triggered Ready becomes the Console's acting character, warns before loss and spends only the held half action", async () => {
  const turn = await import("../module/apps/gc/console-turn.mjs");
  const fight = makeCombat([
    ["ready-owner", actors.get("a1"), 30, true],
    ["interrupted", guard, 20, false]
  ]);
  const own = fight.combatants.get("ready-owner"),
    interrupted = fight.combatants.get("interrupted");
  fight.turn = 1;
  own.flags.spycraft2 = { actions: { round: 1, used: 2 }, readied: { round: 1, trigger: "the door opens" } };
  const messagesBefore = game.messages;
  game.messages = [];
  try {
    assert.ok(await combat.triggerReadied(own));
    assert.equal(fight.combatant.id, interrupted.id, "the interrupted turn remains in place");
    assert.equal(turn.actingBlock(fight).id, own.id);
    assert.match(turn.actingBlock(fight).halfActions, /Readied half action/);
    assert.equal(turn.nextTurnAllowed(fight), false, "first Next warns before dropping a readied action");
    assert.equal(turn.nextTurnAllowed(fight), true, "a deliberate repeat can skip it");
    assert.equal(await combat.spendTurnAction(own, "full"), false);
    assert.equal(own.flags.spycraft2.readiedTriggered.used, false);
    await combat.spendTurnAction(own, "half");
    assert.equal(own.flags.spycraft2.readiedTriggered.used, true);
    assert.equal(own.flags.spycraft2.actions.used, 2, "Ready's original full action stays spent");
    assert.equal(turn.actingBlock(fight).id, interrupted.id, "the Console returns to the interrupted character");
  } finally {
    game.messages = messagesBefore;
  }
});

test("the GC must press twice to skip an untouched player's turn", async () => {
  const { nextTurnAllowed } = await import("../module/apps/gc/console-turn.mjs");
  const fight = makeCombat([["idle-player", actors.get("a1"), 30, true]]),
    previous = game.messages;
  fight.id = "untouched-player";
  game.messages = [];
  try {
    assert.equal(nextTurnAllowed(fight), false);
    assert.equal(nextTurnAllowed(fight), true);
  } finally {
    game.messages = previous;
  }
});

test("a turn whose unspent half actions the sheet already asked about is not asked about twice", async () => {
  const { nextTurnAllowed } = await import("../module/apps/gc/console-turn.mjs");
  const fight = makeCombat([["asked-player", actors.get("a1"), 30, true]]),
    previous = game.messages;
  fight.id = "asked-player";
  game.messages = [];
  try {
    assert.equal(nextTurnAllowed(fight, { ownTurn: true, unspentAnswered: true }), true);
  } finally {
    game.messages = previous;
  }
});

test("an untouched NPC's turn asks twice too, the same as a player's (XG41-04)", async () => {
  const { nextTurnAllowed } = await import("../module/apps/gc/console-turn.mjs");
  const fight = makeCombat([["idle-npc", guard, 30, false]]),
    previous = game.messages;
  fight.id = "untouched-npc";
  game.messages = [];
  try {
    assert.equal(nextTurnAllowed(fight), false);
    assert.equal(nextTurnAllowed(fight), true);
  } finally {
    game.messages = previous;
  }
});

test("Next turn skips a second turn created by a triggered Ready without skipping the next round", async () => {
  const Guarded = combat.fluidCombatClass(
    class {
      async nextTurn() {
        this.turn++;
        if (this.turn >= this.turns.length) {
          this.turn = 0;
          this.round++;
        }
        return this;
      }
    }
  );
  const fight = makeCombat([
    ["before", guard, 30, false],
    ["ready-used", actors.get("a1"), 20, true],
    ["after", boss, 10, false]
  ]);
  Object.setPrototypeOf(fight, Guarded.prototype);
  fight.combatants.get("ready-used").flags.spycraft2 = { readiedTurnSpentRound: 1, actions: { round: 1, used: 2 } };
  await fight.nextTurn();
  assert.equal(fight.combatant.id, "after");
  await fight.nextTurn();
  await fight.nextTurn();
  assert.equal(fight.round, 2);
  assert.equal(fight.combatant.id, "ready-used", "the following round grants its normal turn");
});

test("fluid initiative: record events, immediate actions, end-of-round application", async () => {
  const fight = makeCombat([
    ["c-a1", actors.get("a1"), 22, true],
    ["c-guard", guard, 4, false],
    ["c-boss", boss, 45, false]
  ]);
  const [hero, mook, villain] = ["c-a1", "c-guard", "c-boss"].map(id => fight.combatants.get(id));
  await combat.recordFluidEvent(hero, "aim");
  await combat.recordFluidEvent(hero, "finalAttack", { times: 2 });
  assert.equal(hero.initiative, 22, "logged modifiers wait for the end of the round");
  assert.equal((await combat.recordFluidEvent(hero, "delay", { times: 3 })).count, 19);
  await assert.rejects(() => combat.recordFluidEvent(hero, "press"), /25 or higher/);
  assert.equal((await combat.recordFluidEvent(villain, "press")).count, 25);
  await assert.rejects(() => combat.recordFluidEvent(villain, "press"), /once per round/);
  await combat.recordFluidEvent(villain, "triumph");
  await combat.recordFluidEvent(mook, "failedStressSave");
  await combat.recordFluidEvent(hero, "regroup");
  assert.equal(hero.flags.spycraft2.fluid.modifiers.at(-1).amount, 7, "5 + Int bonus 2");
  const lines = await combat.applyEndOfRound(fight, 1);
  assert.equal(lines.length, 3);
  assert.equal(hero.initiative, 19 + 1 - 4 + 7);
  assert.equal(villain.initiative, 35);
  assert.equal(mook.initiative, 19, "4 − 5 = −1: reeling, +20");
  assert.ok(guard.statuses.has("reeling") && guard.statuses.has("flat-footed"));
  assert.match(lastMessage(), /reeling and flat-footed/);
  assert.deepEqual(hero.flags.spycraft2.fluid.modifiers, []);
  assert.equal((await combat.applyEndOfRound(fight, 1)).length, 0, "nothing is applied twice");
});

test("persistent fatigue queues once each round, respects recovery and GC corrections, and exhaustion uses the cap", async () => {
  combat.registerAutomaticFluidSetting();
  const actor = { ...actors.get("a1"), statuses: new Set(["fatigued"]) };
  const fight = makeCombat([["fatigue", actor, 40, true]]),
    entry = fight.combatants.get("fatigue");
  await combat.queueRoundFatigue(fight);
  await combat.queueRoundFatigue(fight);
  assert.deepEqual(
    entry.flags.spycraft2.fluid.modifiers.map(row => row.id),
    ["fatigued"]
  );
  await combat.applyEndOfRound(fight, 1);
  assert.equal(entry.initiative, 37);
  await combat.applyEndOfRound(fight, 1);
  assert.equal(entry.initiative, 37, "the same ended round is never applied twice");
  fight.round = 2;
  await combat.queueRoundFatigue(fight);
  await combat.applyEndOfRound(fight, 2);
  assert.equal(entry.initiative, 34, "remaining fatigued costs Count in the next round too");
  fight.round = 3;
  await combat.queueRoundFatigue(fight);
  await combat.removeFluidEvent(entry, 0);
  await combat.queueRoundFatigue(fight);
  await combat.applyEndOfRound(fight, 3);
  assert.equal(entry.initiative, 34, "a GC's removed penalty stays removed for that round");
  actor.statuses.clear();
  actor.statuses.add("exhausted");
  fight.round = 4;
  await combat.queueRoundFatigue(fight);
  await combat.recordFluidEvent(entry, "finalAttack");
  await combat.applyEndOfRound(fight, 4);
  assert.equal(entry.initiative, 24, "exhaustion and another loss share the round's −10 limit");
  actor.statuses.clear();
  fight.round = 5;
  await combat.queueRoundFatigue(fight);
  await combat.applyEndOfRound(fight, 5);
  assert.equal(entry.initiative, 24, "recovery stops the next round's penalty");
  actor.statuses.add("fatigued");
  fight.round = 6;
  settings.set("spycraft2.autoFluidEvents", false);
  try {
    await combat.queueRoundFatigue(fight);
    await combat.applyEndOfRound(fight, 6);
    assert.equal(entry.initiative, 24, "the automatic-event setting is honored");
  } finally {
    settings.delete("spycraft2.autoFluidEvents");
  }
});

test("fluid initiative: Delay uses up the round's limit, and a mistaken event can be taken back", async () => {
  const fight = makeCombat([["c-a1", actors.get("a1"), 30, true]]);
  const hero = fight.combatants.get("c-a1");
  await combat.recordFluidEvent(hero, "delay", { times: 8 });
  assert.equal(hero.initiative, 22);
  await combat.recordFluidEvent(hero, "finalAttack", { times: 3 });
  await combat.recordFluidEvent(hero, "aim");
  // The aim was a slip: taking it back leaves the Count alone and the other event recorded.
  const aim = hero.flags.spycraft2.fluid.modifiers.findIndex(entry => entry.id === "aim");
  await combat.removeFluidEvent(hero, aim, hero.flags.spycraft2.fluid.modifiers[aim]);
  assert.deepEqual(
    hero.flags.spycraft2.fluid.modifiers.map(entry => entry.id),
    ["finalAttack"]
  );
  await assert.rejects(() => combat.removeFluidEvent(hero, 5), /no longer logged/);
  await combat.applyEndOfRound(fight, 1);
  assert.equal(hero.initiative, 20, "8 Counts went to Delay, so only 2 of the 6 lost to final attacks still apply");
  assert.match(combat.fluidPreviewLine("delay", { count: 22, immediate: true }), /at once/);
  assert.match(combat.fluidPreviewLine("aim", { count: 22, due: { rows: [], count: 22, delta: 0 } }), /round ends/);
  assert.match(
    combat.fluidPreviewLine("aim", { count: 22, due: { rows: [{}], count: 12, delta: -10, capped: true } }),
    /22 → 12 \(-10, limited to ±10\)/
  );
});

test("delaying on your own turn hands the turn to whoever is next, so nobody is skipped (p.356)", async () => {
  const fight = makeCombat([
    ["c-a1", actors.get("a1"), 22, true],
    ["c-guard", guard, 20, false],
    ["c-boss", boss, 18, false]
  ]);
  const hero = fight.combatants.get("c-a1");
  assert.equal(fight.combatant, hero);
  assert.equal((await combat.recordFluidEvent(hero, "delay", { times: 3 })).count, 19);
  assert.equal(fight.combatant.id, "c-guard", "the guard at 20 acts next; the hero acts again at 19");
  // Someone who is not acting can delay without moving the turn.
  const boss2 = fight.combatants.get("c-boss");
  fight.turn = 0;
  await combat.recordFluidEvent(boss2, "delay", { times: 1 });
  assert.equal(fight.turn, 0);
});

test("group initiative rolls NPCs only and names an agent nobody owns instead of rolling it", async () => {
  const absent = makeActor("absent", "agent", { initiative: { total: 2 } }, { name: "Absent", hasPlayerOwner: false });
  absent.hasPlayerOwner = false;
  const fight = makeCombat([
    ["g1", guard, null, false],
    ["x", absent, null, false]
  ]);
  dice(10);
  assert.equal(await combat.rollGroupInitiative(fight), 1);
  assert.equal(fight.combatants.get("x").initiative, null);
  assert.match(lastMessage(), /Not rolled, no player owns them: Absent/);
});

test("group initiative takes its d20 from the first member's own roll and holds back a member under Shaken review (F5)", async () => {
  const twin = makeActor("guard-twin", "npc", npcSystem({ initiative: { total: 5 } }), { name: "Guard twin" });
  const fight = makeCombat([
    ["g1", guard, null, false],
    ["g2", twin, null, false],
    ["g3", twin, null, false]
  ]);
  let asked = 0;
  // The first member's roll stands in for Combatant#getInitiativeRoll: a kept d20 of 14 (as Lightning Reflexes may
  // choose), plus its own bonus.
  fight.combatants.get("g1").getInitiativeRoll = () => ({
    evaluate: async () => (asked++, { total: 14 + 3, dice: [{ total: 14 }] })
  });
  fight.combatants.get("g2").getInitiativeRoll = () => ({ evaluate: async () => ({ total: 0, dice: [] }) });
  fight.combatants.get("g3").getInitiativeRoll = () => {
    throw new Error("Review the Shaken sources before rolling Initiative.");
  };
  assert.equal(await combat.rollGroupInitiative(fight, { single: true }), 1);
  assert.equal(asked, 1, "one roll for the group");
  assert.equal(fight.combatants.get("g1").initiative, 14 + 3);
  assert.equal(fight.combatants.get("g2").initiative, 14 + 5, "each member adds its own bonus");
  assert.equal(fight.combatants.get("g3").initiative, null);
  assert.match(lastMessage(), /Guard twin: not rolled \(Review the Shaken sources/);
});

test("the tracker menu entries use the Foundry 14 shape and act on the clicked row", async () => {
  const fight = makeCombat([
    ["c-a1", actors.get("a1"), 22, true],
    ["c-guard", guard, 20, false]
  ]);
  game.combat = fight;
  const entries = combat.trackerMenuEntries();
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry), ["label", "icon", "visible", "onClick"]);
    assert.match(entry.icon, /^fa-solid fa-/);
  }
  const row = { dataset: { combatantId: "c-guard" } };
  const find = label => entries.find(entry => entry.label === label);
  assert.equal(find("Spend half action").visible(row), true);
  assert.equal(find("Readied action triggered").visible(row), false);
  await find("Delay 1 Count").onClick(null, row);
  const mook = fight.combatants.get("c-guard");
  assert.equal(mook.initiative, 19);
  // Readying costs a full action (p.355) on the character's own turn; off its turn it is refused.
  assert.ok(!(await find("Ready an action").onClick(null, row)));
  assert.equal(mook.flags.spycraft2?.readied, undefined);
  fight.turn = 1;
  assert.equal(fight.combatant, mook);
  answer({ trigger: "the door opens", endTurn: false });
  await find("Ready an action").onClick(null, row);
  assert.deepEqual(mook.flags.spycraft2.readied, { round: fight.round, trigger: "the door opens" });
  assert.equal(combat.halfActionsLeft(mook), 0);
  assert.equal(find("Ready an action").visible(row), false);
  assert.equal(find("Readied action triggered").visible(row), true);
  // The trigger comes on the acting character's Count; the guard is already lower, so it stays put.
  await find("Readied action triggered").onClick(null, row);
  assert.equal(mook.initiative, 19);
  assert.equal(mook.flags.spycraft2.readied, null);
  game.combat = null;
});

test("group initiative makes one roll per NPC type; tie-breaks are stored", async () => {
  const twin = makeActor("guard2", "npc", npcSystem(), { name: "Guard" });
  const fight = makeCombat([
    ["g1", guard, null, false],
    ["g2", guard, null, false],
    ["b", boss, null, false],
    ["h", actors.get("a1"), null, true]
  ]);
  dice(10, 15);
  assert.equal(await combat.rollGroupInitiative(fight), 2);
  assert.deepEqual(
    ["g1", "g2", "b", "h"].map(id => fight.combatants.get(id).initiative),
    [13, 13, 18, null]
  );
  assert.match(lastMessage(), /Guard Count 13/);
  // A late guard joins the guards' Count without a roll.
  const late = makeActor("g9", "combatant", null, {
    name: "Guard",
    actor: guard,
    initiative: null,
    parent: fight,
    actorId: guard.id
  });
  fight.combatants.set("g9", late);
  assert.equal(await combat.rollGroupInitiative(fight), 1);
  assert.equal(late.initiative, 13);
  assert.match(lastMessage(), /joins/);
  fight.combatants.delete?.("g9");
  dice(4, 17);
  assert.equal(await combat.rollTiebreaks(fight), 2);
  const sorted = [fight.combatants.get("g1"), fight.combatants.get("g2")].sort(
    (a, b) => b.flags.spycraft2.tiebreak - a.flags.spycraft2.tiebreak
  );
  assert.equal(sorted[0].id, "g2");
  // A third joins the tie: only the newcomer rolls, so the first two keep their places.
  const kept = sorted.map(c => c.flags.spycraft2.tiebreak);
  const third = makeActor("g3", "combatant", null, { name: "Guard", actor: guard, initiative: 13, parent: fight });
  fight.combatants.set("g3", third);
  dice(9);
  assert.equal(await combat.rollTiebreaks(fight), 1);
  assert.deepEqual(
    sorted.map(c => c.flags.spycraft2.tiebreak),
    kept
  );
  const Sorted = combat.fluidCombatClass(class {});
  const order = [
    { id: "x", initiative: 12, actor: { system: { initiative: { total: 1 } } }, flags: {} },
    { id: "y", initiative: 12, actor: { system: { initiative: { total: 6 } } }, flags: {} }
  ].sort(new Sorted()._sortCombatants);
  assert.equal(order[0].id, "y", "equal Counts: higher Initiative bonus first");
  void twin;
});

test("core Next Turn uses the unresolved-attack guard without rechecking an approved Console press", async () => {
  const { nextTurnAllowed, passGroup } = await import("../module/apps/gc/console-turn.mjs");
  const Guarded = combat.fluidCombatClass(
    class {
      async nextTurn() {
        this.turn++;
        return this;
      }
    },
    { canAdvance: nextTurnAllowed }
  );
  const fight = makeCombat([
    ["guard", guard, 15, false],
    ["hero", actors.get("a1"), 10, true]
  ]);
  fight.id = "guarded-core";
  Object.setPrototypeOf(fight, Guarded.prototype);
  fight.combatant.flags.spycraft2 = { actions: { round: 1, used: 1 } };
  const before = game.messages;
  game.messages = [{ speaker: { actor: guard.id }, flags: { spycraft2: { checkKind: "attack", rawTotal: 15 } } }];
  try {
    await fight.nextTurn();
    assert.equal(fight.turn, 0, "the core button cannot silently skip Resolve");
    await fight.nextTurn();
    assert.equal(fight.turn, 1, "a second deliberate press can move on");
    fight.turn = 0;
    assert.equal(nextTurnAllowed(fight), false);
    assert.equal(nextTurnAllowed(fight), true);
    await fight.nextTurn({ spycraft2Checked: true });
    assert.equal(fight.turn, 1, "the Console's second press is not refused by a second guard");
    fight.turn = 0;
    assert.equal(
      await passGroup(fight, [fight.combatant]),
      0,
      "automatic mob advancement never acknowledges its own warning"
    );
    assert.equal(fight.turn, 0);
  } finally {
    game.messages = before;
  }
});

test("surprise round dialog flags the winners", async () => {
  const fight = makeCombat([["h", actors.get("a1"), 10, true]]);
  answer({ aware: "some", players: 14, opponents: 19, actingGroup: "opponents" });
  const result = await combat.surpriseRoundDialog(fight);
  assert.equal(result.occurs, true);
  assert.deepEqual(fight.flags.spycraft2.surprise.winners, ["opponents"]);
});

test("Back in conflict setup can return to participants and cancel without creating a conflict", async () => {
  const before = conflicts.conflictRows();
  const messageCount = messages.length;
  answer(
    { type: "chase", name: "Draft pursuit", predator: "Agents", prey: "Courier" },
    { back: true, values: { lead: "", p0: "6", q0: "4" } },
    null
  );
  assert.equal(await conflicts.startConflictDialog(), null);
  assert.deepEqual(conflicts.conflictRows(), before);
  assert.equal(messages.length, messageCount);
});

test("Back in conflict setup creates only the final revised conflict", async () => {
  const before = conflicts.conflictRows().length;
  answer(
    { type: "chase", name: "Draft pursuit", predator: "Agents", prey: "Courier" },
    { back: true, values: { lead: "2", p0: "6", q0: "4" } },
    { type: "chase", name: "Revised pursuit", predator: "Scouts", prey: "Courier" },
    { lead: 2, p0: 6, q0: 4 }
  );
  const id = await conflicts.startConflictDialog();
  assert.equal(conflicts.conflictRows().length, before + 1);
  const row = conflicts.conflictRows().find(row => row.id === id);
  assert.equal(row.name, "Revised pursuit");
  assert.equal(row.predator, "Scouts");
  assert.equal(row.lead, 2);
  answer({ action: "remove", lead: 2 });
  await conflicts.manageConflict(id);
});

test("a Dramatic Conflict runs start to finish through the tracker", async () => {
  answer(
    { type: "chase", name: "Docks", predator: "Agents", prey: "Courier" },
    { lead: 2, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  assert.equal(conflicts.conflictRows()[0].lead, 2);
  answer({ strategy: "redline", confirmOther: false }, { strategy: "outfox", confirmOther: false });
  await conflicts.advanceConflict(id);
  await conflicts.advanceConflict(id);
  assert.match(lastMessage(), /Strategies revealed/);
  answer({ predator: 24, predatorCritical: "", prey: 15, preyCritical: "", tieWinner: "" });
  await conflicts.advanceConflict(id);
  answer({ "pick-lead": 3, leadShift: "" });
  await conflicts.advanceConflict(id);
  const row = conflicts.conflictRows()[0];
  assert.deepEqual([row.lead, row.winner], [0, "predator"]);
  assert.match(lastMessage(), /Agents \(predator\) wins/);
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
  assert.equal(conflicts.conflictRows().length, 0);
});

test("chained chases go front to back, and a crash ends a pair", async () => {
  answer(
    { type: "chase", name: "Front", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const front = await conflicts.startConflictDialog();
  answer(
    { type: "chase", name: "Rear", predator: "Police", prey: "Agents", chainBehind: front },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const rear = await conflicts.startConflictDialog();
  assert.deepEqual(state.getConflicts()[front].chain, { group: front, order: 0 });
  assert.deepEqual(state.getConflicts()[rear].chain, { group: front, order: 1 });
  assert.equal(state.getConflicts()[rear].room, "close", "a chase without vehicles still keeps its room");
  assert.equal(await conflicts.advanceConflict(rear), null, "the rear pair waits for the front pair");
  assert.equal(state.getConflicts()[rear].step, "strategies");
  answer({ action: "crash-prey", lead: 5 });
  await conflicts.manageConflict(front);
  const ended = state.getConflicts()[front];
  assert.deepEqual([ended.winner, ended.crashed, ended.step], ["predator", "prey", "ended"]);
  assert.ok(messages.some(message => /Roll Courier&#x27;s crash: 1d4 lethal on foot/.test(message.content)));
  assert.match(lastMessage(), /Agents \(predator\) wins/);
  answer({ strategy: "redline", confirmOther: false });
  await conflicts.advanceConflict(rear);
  assert.equal(state.getConflicts()[rear].predator.strategy, "redline", "a finished pair no longer holds the chain");
  for (const id of [front, rear]) {
    answer({ action: "remove", lead: 0 });
    await conflicts.manageConflict(id);
  }
});

test("a participant who crashes in one chained pair is out of every pair of the chain", async () => {
  answer(
    { type: "chase", name: "Front", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const front = await conflicts.startConflictDialog();
  answer(
    { type: "chase", name: "Rear", predator: "Police", prey: "Agents", chainBehind: front },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const rear = await conflicts.startConflictDialog();
  const crashRolls = () => messages.filter(message => /Roll Agents&#x27;s crash/.test(message.content)).length;
  const before = crashRolls();
  answer({ action: "crash-predator", lead: 5 });
  await conflicts.manageConflict(front);
  const ahead = state.getConflicts()[front],
    behind = state.getConflicts()[rear];
  assert.deepEqual([ahead.winner, ahead.crashed], ["prey", "predator"]);
  assert.deepEqual([behind.winner, behind.crashed, behind.step], ["predator", "prey", "ended"]);
  assert.equal(crashRolls(), before + 1, "the crash damage is rolled once");
  assert.ok(messages.some(message => /Agents crashed in Front and is out of this chase too/.test(message.content)));
  for (const id of [front, rear]) {
    answer({ action: "remove", lead: 0 });
    await conflicts.manageConflict(id);
  }
});

test("a crash that fails part-way through the chain finishes from Next step without a second roll", async () => {
  answer(
    { type: "chase", name: "Front", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const front = await conflicts.startConflictDialog();
  answer(
    { type: "chase", name: "Rear", predator: "Police", prey: "Agents", chainBehind: front },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const rear = await conflicts.startConflictDialog();
  const crashRolls = () => messages.filter(message => /Roll Agents&#x27;s crash/.test(message.content)).length;
  const before = crashRolls();
  const create = ChatMessage.create;
  let failed = false;
  ChatMessage.create = async data => {
    if (!failed && /out of this chase too/.test(data.content ?? "")) {
      failed = true;
      throw new Error("chat lost");
    }
    return create(data);
  };
  try {
    answer({ action: "crash-predator", lead: 5 });
    await conflicts.manageConflict(front).catch(() => null);
  } finally {
    ChatMessage.create = create;
  }
  assert.ok(failed);
  assert.deepEqual(state.getConflicts()[front].chainCrash, { side: "predator" }, "the unfinished reach is kept");
  // Before Next step, a crash of the same participant chosen from Manage on a pair the crash has not yet reached
  // lands the owed crash there instead, and rolls nothing new.
  await state.saveConflict(rear, { ...state.getConflicts()[rear], winner: null, crashed: null, step: "strategies" });
  answer({ action: "crash-prey", lead: 5 });
  await conflicts.manageConflict(rear).catch(() => null);
  assert.equal(crashRolls(), before + 1, "no second crash roll from Manage");
  assert.equal(state.getConflicts()[front].chainCrash, undefined);
  assert.deepEqual([state.getConflicts()[rear].winner, state.getConflicts()[rear].crashed], ["predator", "prey"]);
  await state.saveConflict(front, { ...state.getConflicts()[front], chainCrash: { side: "predator" } });
  assert.equal(conflicts.conflictRows().find(entry => entry.id === front).canAdvance, true);
  // The other pair was saved as ended before its announcement failed; Next step on any pair finishes the rest.
  await conflicts.advanceConflict(rear);
  assert.equal(state.getConflicts()[front].chainCrash, undefined);
  assert.deepEqual([state.getConflicts()[rear].winner, state.getConflicts()[rear].crashed], ["predator", "prey"]);
  assert.equal(crashRolls(), before + 1, "the crash damage is rolled once");
  assert.equal(conflicts.conflictRows().find(entry => entry.id === front).canAdvance, false);
  // A marker left before any pair was reached is carried through the chain the same way.
  await state.saveConflict(rear, { ...state.getConflicts()[rear], winner: null, crashed: null, step: "strategies" });
  await state.saveConflict(front, { ...state.getConflicts()[front], chainCrash: { side: "predator" } });
  await conflicts.advanceConflict(front);
  assert.deepEqual([state.getConflicts()[rear].winner, state.getConflicts()[rear].crashed], ["predator", "prey"]);
  assert.equal(state.getConflicts()[front].chainCrash, undefined);
  assert.equal(crashRolls(), before + 1);
  // Nor can another Manage change on an unreached pair (a concession) win it for the crashed participant first.
  await state.saveConflict(rear, { ...state.getConflicts()[rear], winner: null, crashed: null, step: "strategies" });
  await state.saveConflict(front, { ...state.getConflicts()[front], chainCrash: { side: "predator" } });
  answer({ action: "concedePredator", lead: 5 });
  await conflicts.manageConflict(rear);
  assert.deepEqual(
    [state.getConflicts()[rear].winner, state.getConflicts()[rear].crashed],
    ["predator", "prey"],
    "the owed crash lands and the concession is refused"
  );
  assert.equal(state.getConflicts()[front].chainCrash, undefined);
  assert.equal(crashRolls(), before + 1);
  for (const id of [front, rear]) {
    answer({ action: "remove", lead: 0 });
    await conflicts.manageConflict(id);
  }
});

test("a Manage change submitted after another GC ended the chase is refused, not saved over it", async () => {
  answer(
    { type: "chase", name: "Held room", predator: "Agents", prey: "Courier", room: "tight" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  let opened = false,
    release;
  const gate = new Promise(resolve => (release = resolve));
  answer(async () => {
    opened = true;
    await gate;
    return { action: "room", room: "open", lead: 5 };
  });
  const held = conflicts.manageConflict(id);
  while (!opened) await new Promise(resolve => setTimeout(resolve, 0));
  answer({ action: "crash-prey", lead: 5 });
  await conflicts.manageConflict(id);
  const ended = state.getConflicts()[id];
  assert.equal(ended.winner, "predator");
  release();
  await held;
  assert.deepEqual(state.getConflicts()[id], ended, "the held room change does not bring the chase back");
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("a Strategy held while another GC changes the Room from Manage is refused and keeps the new Room", async () => {
  answer(
    { type: "chase", name: "Held step", predator: "Agents", prey: "Courier", room: "close" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  let opened = false,
    release;
  const gate = new Promise(resolve => (release = resolve));
  answer(async () => {
    opened = true;
    await gate;
    return { strategy: "redline", confirmOther: false };
  });
  const held = conflicts.advanceConflict(id);
  while (!opened) await new Promise(resolve => setTimeout(resolve, 0));
  answer({ action: "room", room: "tight", lead: 5 });
  await conflicts.manageConflict(id);
  const changed = state.getConflicts()[id];
  assert.equal(changed.room, "tight");
  release();
  await held;
  assert.deepEqual(state.getConflicts()[id], changed, "the held Strategy does not restore the old Room");
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("a chase rated by hand can still change its Maneuvering Room from Manage", async () => {
  answer(
    { type: "chase", name: "Hand rated", predator: "Agents", prey: "Courier", room: "tight" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  assert.equal(state.getConflicts()[id].chase, undefined);
  let content = "";
  answer(async dialog => {
    content = JSON.stringify(dialog ?? {});
    return { action: "room", room: "open", lead: 5 };
  });
  await conflicts.manageConflict(id);
  assert.match(content, /name=\\"room\\"/, "Manage shows the room field");
  assert.doesNotMatch(content, /smashSide/, "no Smash without chase participants");
  assert.equal(state.getConflicts()[id].room, "open");
  assert.match(lastMessage(), /Maneuvering Room/);
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("an interrupted crash resumes from Next step without rolling its damage twice", async () => {
  answer(
    { type: "chase", name: "Bridge", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const crashRolls = () => messages.filter(message => /Roll Courier&#x27;s crash/.test(message.content)).length;
  // The crash's damage step fails: the end is saved with the crash still owed and marked as started.
  const create = ChatMessage.create;
  ChatMessage.create = async data =>
    /Roll Courier&#x27;s crash/.test(data.content) ? Promise.reject(new Error("chat offline")) : create(data);
  answer({ action: "crash-prey", lead: 5 });
  await assert.rejects(conflicts.manageConflict(id), /chat offline/);
  ChatMessage.create = create;
  let saved = state.getConflicts()[id];
  assert.deepEqual([saved.winner, saved.step, saved.pendingCrash?.started], ["predator", "ended", true]);
  assert.equal(conflicts.conflictRows().find(row => row.id === id).canAdvance, true);
  const before = crashRolls();
  await conflicts.advanceConflict(id);
  saved = state.getConflicts()[id];
  assert.equal(saved.pendingCrash, undefined);
  assert.equal(saved.crashed, "prey");
  assert.equal(crashRolls(), before, "a started crash is not rolled again");
  assert.ok(messages.some(message => /crash was interrupted after its damage roll began/.test(message.content)));
  assert.match(lastMessage(), /Agents \(predator\) wins/);
  assert.equal(conflicts.conflictRows().find(row => row.id === id).canAdvance, false);
  // A crash owed but never started (the failure came before it) is rolled when resumed, once.
  await state.saveConflict(id, {
    ...saved,
    winner: "prey",
    pendingCrash: { side: "prey", note: "Courier gets away, but Bail Out! ends the escape in a crash." }
  });
  await conflicts.advanceConflict(id);
  assert.equal(crashRolls(), before + 1);
  assert.equal(state.getConflicts()[id].pendingCrash, undefined);
  assert.equal(state.getConflicts()[id].winner, "prey", "the crash does not take the win away");
  assert.ok(messages.some(message => /Bail Out! ends the escape in a crash/.test(message.content)));
  await conflicts.advanceConflict(id);
  assert.equal(crashRolls(), before + 1, "a finished crash is not repeated");
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("a winning Bail Out! keeps its victory and its owed crash through an interrupted Advantages step", async () => {
  const rules = await import("../module/rules/gc/conflict.mjs");
  const fast = { Acceleration: 10, Turning: 10 };
  const atAdvantages = (lead = 5, predatorWins = false) => {
    let c = rules.startConflict("chase", {
      lead,
      predator: { name: "Hunters", ratings: fast, feats: [] },
      prey: { name: "Runner", ratings: fast, feats: ["Bail Out!"] }
    });
    c = rules.chooseStrategy(c, "predator", "attack-run", { confirmOther: true });
    c = rules.chooseStrategy(c, "prey", "long-gone", { confirmOther: true });
    const results = predatorWins
      ? { predator: { result: 12 }, prey: { result: 10 } }
      : { predator: { result: 10 }, prey: { result: 12 } };
    return { ...rules.resolveCheck(c, results), name: "Rooftops" };
  };
  const crashRolls = () => messages.filter(message => /Roll Runner&#x27;s crash/.test(message.content)).length;
  const create = ChatMessage.create;
  const failOn = pattern => {
    ChatMessage.create = async data =>
      pattern.test(data.content) ? Promise.reject(new Error("chat offline")) : create(data);
  };
  for (const [label, pattern, started] of [
    ["the Advantages announcement", /Victory\. Lead/, false],
    ["the crash damage", /Roll Runner&#x27;s crash/, true]
  ]) {
    const id = `bail-${label.replace(/\W+/g, "-")}`;
    await state.saveConflict(id, atAdvantages());
    failOn(pattern);
    answer({ "pick-victory": 1, leadShift: "" });
    // The tracker reports the failure to the GC (a plain error is shown as a refusal) instead of throwing.
    assert.equal(await conflicts.advanceConflict(id), false, label);
    ChatMessage.create = create;
    const saved = state.getConflicts()[id];
    assert.deepEqual(
      [saved.winner, saved.step, saved.pendingCrash?.side, !!saved.pendingCrash?.started],
      ["prey", "ended", "prey", started],
      label
    );
    const before = crashRolls();
    await conflicts.advanceConflict(id);
    const done = state.getConflicts()[id];
    assert.deepEqual([done.winner, done.crashed, done.pendingCrash], ["prey", "prey", undefined], label);
    // Failing before the damage began rolls it on resume; failing during it asks the GC to check the chat instead.
    assert.equal(crashRolls(), before + (started ? 0 : 1), label);
    assert.match(lastMessage(), /Runner \(prey\) wins/, label);
    answer({ action: "remove", lead: 0 });
    await conflicts.manageConflict(id);
  }
  // Two GCs open the Advantages dialog; the second submits only after the first has finished the victory and crash.
  await state.saveConflict("bail-stale", atAdvantages());
  let release;
  const gate = new Promise(resolve => (release = resolve));
  answer(
    async () => {
      await gate;
      return { "pick-victory": 1, leadShift: "" };
    },
    { "pick-victory": 1, leadShift: "" }
  );
  const stale = conflicts.advanceConflict("bail-stale");
  const rollsBefore = crashRolls();
  await conflicts.advanceConflict("bail-stale");
  const finished = state.getConflicts()["bail-stale"];
  assert.deepEqual([finished.winner, finished.crashed, finished.pendingCrash], ["prey", "prey", undefined]);
  assert.equal(crashRolls(), rollsBefore + 1);
  release();
  await stale;
  assert.deepEqual(state.getConflicts()["bail-stale"], finished, "the stale dialog changes nothing");
  assert.equal(crashRolls(), rollsBefore + 1, "and does not re-arm the crash");
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict("bail-stale");
  // A critical ends the chase at the opposed check itself: the Bail Out! crash is still owed and rolled once.
  {
    let c = rules.startConflict("chase", {
      lead: 1,
      predator: { name: "Hunters", ratings: fast, feats: [] },
      prey: { name: "Runner", ratings: fast, feats: ["Bail Out!"] }
    });
    c = rules.chooseStrategy(c, "predator", "redline", { confirmOther: true });
    c = rules.chooseStrategy(c, "prey", "long-gone", { confirmOther: true });
    await state.saveConflict("bail-critical", { ...c, name: "Rooftops" });
    const rolled = crashRolls();
    answer({ predator: 12, predatorCritical: "success", prey: 10, preyCritical: "", tieWinner: "" });
    await conflicts.advanceConflict("bail-critical");
    const ended = state.getConflicts()["bail-critical"];
    assert.deepEqual([ended.winner, ended.crashed, ended.pendingCrash], ["predator", "prey", undefined]);
    assert.equal(crashRolls(), rolled + 1);
    answer({ action: "remove", lead: 0 });
    await conflicts.manageConflict("bail-critical");
  }
  // Caught in the Bail Out! round: the Predator's win stands and the Prey still crashes, once.
  await state.saveConflict("bail-caught", atAdvantages(1, true));
  const before = crashRolls();
  answer({ "pick-lead": 1, leadShift: "" });
  await conflicts.advanceConflict("bail-caught");
  const caught = state.getConflicts()["bail-caught"];
  assert.deepEqual([caught.winner, caught.crashed, caught.pendingCrash], ["predator", "prey", undefined]);
  assert.equal(crashRolls(), before + 1);
  assert.ok(
    messages.some(message => /Runner loses, and Bail Out! still ends the round in a crash/.test(message.content))
  );
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict("bail-caught");
});

test("a winner who swaps roles and spends Smash in one round keeps the points and the effect they chose", async () => {
  const rules = await import("../module/rules/gc/conflict.mjs");
  const fast = { Acceleration: 10, Turning: 10 };
  const atAdvantages = (holder, winner) => {
    let c = rules.startConflict("chase", {
      lead: 5,
      predator: { name: "Hunters", ratings: fast, feats: [] },
      prey: { name: "Runner", ratings: fast, feats: [] }
    });
    c = rules.chooseStrategy(c, "predator", winner === "predator" ? "quick-reverse" : "redline");
    c = rules.chooseStrategy(c, "prey", winner === "prey" ? "quick-reverse" : "outfox");
    c = rules.resolveCheck(c, {
      predator: { result: winner === "predator" ? 12 : 10 },
      prey: { result: winner === "prey" ? 12 : 10 }
    });
    return { ...c, name: "Skyline", chase: { room: "open", smash: { side: holder, points: 3 } } };
  };
  const run = async (key, holder, winner, input) => {
    const id = `swap-smash-${key}`;
    await state.saveConflict(id, atAdvantages(holder, winner));
    const from = messages.length;
    let content = "";
    answer(async dialog => {
      content = JSON.stringify(dialog ?? {});
      return { "pick-swap": 1, leadShift: "", ...input };
    });
    await conflicts.advanceConflict(id);
    const saved = state.getConflicts()[id],
      said = messages
        .slice(from)
        .map(message => message.content)
        .join("\n");
    answer({ action: "remove", lead: 0 });
    await conflicts.manageConflict(id);
    return { saved, said, content };
  };
  // The Predator holds the Smash points, wins, swaps and spends 1: the Lead is cut as the dialog offered, and the
  // remaining points stay with that participant, who is now the Prey.
  const hunter = await run("predator", "predator", "predator", { spendSmash: true });
  assert.match(hunter.content, /cut the Lead by 1 more/);
  assert.equal(hunter.saved.prey.name, "Hunters");
  assert.equal(hunter.saved.lead, 5, "Swap +1, Smash −1");
  assert.deepEqual(hunter.saved.chase.smash, { side: "prey", points: 2 });
  assert.match(hunter.said, /Hunters — Smash spent: Lead −1\./);
  // The Prey holds them, wins, swaps and spends 1: the Defense bonus as offered, and the points go with them.
  const runner = await run("prey", "prey", "prey", { spendSmash: true });
  assert.match(runner.content, /gain \+4 Defense/);
  assert.equal(runner.saved.predator.name, "Runner");
  assert.equal(runner.saved.lead, 6, "Swap +1 only");
  assert.deepEqual(runner.saved.chase.smash, { side: "predator", points: 2 });
  assert.match(runner.said, /Runner — Smash spent: \+4 Defense until the start of their next Initiative Count\./);
  // The loser holds them: nothing to spend, and the points still follow their holder across the Swap.
  const loser = await run("loser", "prey", "predator", {});
  assert.doesNotMatch(loser.content, /spendSmash/);
  assert.equal(loser.saved.predator.name, "Runner");
  assert.deepEqual(loser.saved.chase.smash, { side: "predator", points: 3 });
  // The last point spent in a Swap round leaves nobody holding Smash.
  const id = "swap-smash-last";
  await state.saveConflict(id, {
    ...atAdvantages("predator", "predator"),
    chase: { room: "open", smash: { side: "predator", points: 1 } }
  });
  answer({ "pick-swap": 1, leadShift: "", spendSmash: true });
  await conflicts.advanceConflict(id);
  assert.equal(state.getConflicts()[id].chase.smash, null);
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("two GCs resuming the same owed crash at once roll it once", async () => {
  const owed = () => ({
    ...state.getConflicts()[id],
    winner: "predator",
    step: "ended",
    pendingCrash: { side: "prey", note: "Courier crashes and is out of the chase." }
  });
  answer(
    { type: "chase", name: "Overpass", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const crashRolls = () => messages.filter(message => /Roll Courier&#x27;s crash/.test(message.content)).length;
  // Two calls on this client (two clicks, or the end of a step and a click) overlap.
  await state.saveConflict(id, owed());
  let before = crashRolls();
  const results = await Promise.all([conflicts.advanceConflict(id), conflicts.advanceConflict(id)]);
  assert.equal(crashRolls(), before + 1);
  assert.equal(results.filter(result => result?.crashed === "prey").length, 1, "only one call announces the end");
  assert.equal(state.getConflicts()[id].pendingCrash, undefined);
  // Two other GC clients both hand the crash to the lead GC, whose client takes them one at a time.
  CONFIG.queries ??= {};
  conflicts.registerCrashQuery();
  const users = game.users,
    self = game.user;
  game.users = {
    activeGM: {
      id: "lead",
      query: (name, data) => {
        game.user = { isGM: true, id: "lead" };
        try {
          return CONFIG.queries[name](structuredClone(data), { user: { isGM: true, id: "gm" } });
        } finally {
          game.user = self;
        }
      }
    }
  };
  try {
    await state.saveConflict(id, owed());
    before = crashRolls();
    const remote = await Promise.all([conflicts.runPendingCrash(id), conflicts.runPendingCrash(id)]);
    assert.equal(crashRolls(), before + 1);
    assert.deepEqual(remote.map(result => result.ran).sort(), [false, true]);
    assert.deepEqual(await conflicts.answerCrashQuery({ id }, { user: { isGM: false, id: "player" } }), {
      error: "Only a GC can resolve a conflict's crash."
    });
  } finally {
    game.users = users;
    game.user = self;
  }
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("two GCs choosing a crash from Manage at once record and roll it once", async () => {
  answer(
    { type: "chase", name: "Underpass", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const crashRolls = () => messages.filter(message => /Roll Courier&#x27;s crash/.test(message.content)).length;
  const before = crashRolls();
  answer({ action: "crash-prey", lead: 5 }, { action: "crash-prey", lead: 5 });
  const results = await Promise.all([conflicts.manageConflict(id), conflicts.manageConflict(id)]);
  assert.equal(crashRolls(), before + 1);
  assert.equal(results.filter(result => result?.crashed === "prey").length, 1);
  const saved = state.getConflicts()[id];
  assert.deepEqual([saved.winner, saved.crashed, saved.pendingCrash], ["predator", "prey", undefined]);
  // A crash chosen later from a view opened before the end changes nothing.
  answer({ action: "crash-predator", lead: 5 });
  await conflicts.manageConflict(id);
  assert.equal(state.getConflicts()[id].winner, "predator");
  assert.equal(crashRolls(), before + 1);
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("a crash chosen from Manage is refused when the roles swapped while the dialog was open", async () => {
  answer(
    { type: "chase", name: "Ring road", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const crashRolls = () =>
    messages.filter(message => /Roll (Courier|Agents)&#x27;s crash/.test(message.content)).length;
  const before = crashRolls();
  let opened = false,
    release;
  const gate = new Promise(resolve => (release = resolve));
  answer(async () => {
    opened = true;
    await gate;
    return { action: "crash-prey", lead: 5 };
  });
  const held = conflicts.manageConflict(id);
  while (!opened) await new Promise(resolve => setTimeout(resolve, 0));
  // Another GC's Swap lands while this dialog still shows the Courier as Prey.
  const open = state.getConflicts()[id];
  await state.saveConflict(id, {
    ...open,
    predator: open.prey,
    prey: open.predator,
    swapped: (open.swapped ?? 0) + 1
  });
  const swapped = state.getConflicts()[id];
  release();
  await held;
  assert.deepEqual(state.getConflicts()[id], swapped, "the stale crash choice changes nothing");
  assert.equal(crashRolls(), before);
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("a vehicle in two chained pairs pays one round of fuel, not two", async () => {
  answer(
    { type: "chase", name: "Bridge A", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const first = await conflicts.startConflictDialog();
  answer(
    { type: "chase", name: "Bridge B", predator: "Courier", prey: "Runner" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const second = await conflicts.startConflictDialog();
  const vehicle = name => ({
    name,
    type: "vehicle",
    uuid: `Actor.${name}`,
    charges: 0,
    system: { fuel: { empty: false }, fuelUsed: 0 },
    async update(change) {
      this.charges++;
      this.system.fuelUsed = change["system.fuelUsed"];
    }
  });
  const cars = { "Actor.car": vehicle("car"), "Actor.van": vehicle("van"), "Actor.bike": vehicle("bike") };
  const previous = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid => cars[uuid] ?? previous?.(uuid) ?? null;
  try {
    const owe = (id, predator, prey) =>
      state.saveConflict(id, {
        ...state.getConflicts()[id],
        chain: { group: "g1" },
        chase: { ...(state.getConflicts()[id].chase ?? {}), predator, prey },
        pendingFuel: { round: 2, sides: ["predator", "prey"] }
      });
    // The van chases the bike in one pair and flees the car in the next.
    await owe(first, "Actor.car", "Actor.van");
    await owe(second, "Actor.van", "Actor.bike");
    await Promise.all([conflicts.settleFuel(first), conflicts.settleFuel(second)]);
    assert.deepEqual(
      Object.values(cars).map(car => car.charges),
      [1, 1, 1],
      "each vehicle is charged once for the round"
    );
    assert.equal(state.getConflicts()[first].pendingFuel, undefined);
    assert.equal(state.getConflicts()[second].pendingFuel, undefined);
    // The next round charges the shared van again, once.
    await owe(first, "Actor.car", "Actor.van");
    await state.saveConflict(first, {
      ...state.getConflicts()[first],
      pendingFuel: { round: 3, sides: ["predator", "prey"] }
    });
    await conflicts.settleFuel(first);
    assert.equal(cars["Actor.van"].charges, 2);
  } finally {
    await state.saveConflict(first, null);
    await state.saveConflict(second, null);
    if (previous) globalThis.fromUuidSync = previous;
    else delete globalThis.fromUuidSync;
  }
});

test("a shared vehicle's unconfirmed or handed-off fuel charge in one chained pair is not charged by the next", async () => {
  answer(
    { type: "chase", name: "Pier A", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const first = await conflicts.startConflictDialog();
  answer(
    { type: "chase", name: "Pier B", predator: "Courier", prey: "Runner" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const second = await conflicts.startConflictDialog();
  const vehicle = name => ({
    name,
    type: "vehicle",
    uuid: `Actor.${name}`,
    charges: 0,
    system: { fuel: { empty: false }, fuelUsed: 0 },
    async update(change) {
      this.charges++;
      this.system.fuelUsed = change["system.fuelUsed"];
    }
  });
  const cars = { "Actor.car": vehicle("car"), "Actor.van": vehicle("van"), "Actor.bike": vehicle("bike") };
  const previous = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid => cars[uuid] ?? previous?.(uuid) ?? null;
  try {
    const owe = (id, predator, prey, pendingFuel) =>
      state.saveConflict(id, {
        ...state.getConflicts()[id],
        chain: { group: "g2" },
        chase: { ...(state.getConflicts()[id].chase ?? {}), predator, prey },
        pendingFuel
      });
    // The van's charge in the first pair began and its answer was lost: the second pair leaves the van alone.
    await owe(first, "Actor.car", "Actor.van", { round: 2, sides: ["prey"], started: "prey" });
    await owe(second, "Actor.van", "Actor.bike", { round: 2, sides: ["predator", "prey"] });
    await conflicts.settleFuel(second);
    assert.deepEqual([cars["Actor.van"].charges, cars["Actor.bike"].charges], [0, 1]);
    // The first pair hands the van to the GC to check, and records it as settled for the round.
    await conflicts.settleFuel(first);
    assert.match(lastMessage(), /Courier&#x27;s fuel for round 2 was interrupted/);
    assert.deepEqual(state.getConflicts()[first].fuelCharged, { round: 2, actors: ["Actor.van"] });
    // A handoff made first is a receipt too: the next pair does not charge the van for that round.
    await owe(first, "Actor.car", "Actor.van", { round: 3, sides: ["prey"], started: "prey" });
    await conflicts.settleFuel(first);
    await owe(second, "Actor.van", "Actor.bike", { round: 3, sides: ["predator", "prey"] });
    await conflicts.settleFuel(second);
    assert.deepEqual([cars["Actor.van"].charges, cars["Actor.bike"].charges], [0, 2]);
  } finally {
    await state.saveConflict(first, null);
    await state.saveConflict(second, null);
    if (previous) globalThis.fromUuidSync = previous;
    else delete globalThis.fromUuidSync;
  }
});

test("a Strategy or new round chosen while another GC ends the chase does not bring it back", async () => {
  answer(
    { type: "chase", name: "Causeway", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  let release,
    opened = false;
  const gate = new Promise(resolve => (release = resolve));
  answer(async () => {
    opened = true;
    await gate;
    return { strategy: "redline", confirmOther: false };
  });
  const held = conflicts.advanceConflict(id);
  while (!opened) await new Promise(resolve => setTimeout(resolve, 0));
  answer({ action: "crash-prey", lead: 5 });
  await conflicts.manageConflict(id);
  const ended = state.getConflicts()[id];
  assert.equal(ended.winner, "predator");
  release();
  await held;
  assert.deepEqual(state.getConflicts()[id], ended, "the held Strategy changes nothing");
  // A stale end-of-round step is refused the same way.
  await state.saveConflict(id, { ...ended, winner: null, crashed: null, step: "outside" });
  const outside = state.getConflicts()[id];
  await state.saveConflict(id, { ...outside, round: outside.round + 1, step: "strategies" });
  const moved = state.getConflicts()[id];
  assert.equal(
    await conflicts.commitTransition(id, { step: "outside", round: outside.round, turns: 0 }, outside).then(r => r.ran),
    false
  );
  assert.deepEqual(state.getConflicts()[id], moved);
  answer({ action: "remove", lead: 0 });
  await conflicts.manageConflict(id);
});

test("a round's fuel is owed with the round and settled once per vehicle, even after a failed charge", async () => {
  answer(
    { type: "chase", name: "Coast road", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const vehicle = (name, fail = 0) => ({
    name,
    type: "vehicle",
    uuid: `Actor.${name}`,
    fails: fail,
    system: { fuel: { empty: false }, fuelUsed: 0 },
    async update(change) {
      if (this.fails-- > 0) throw new Error("update lost");
      this.system.fuelUsed = change["system.fuelUsed"];
    }
  });
  const car = vehicle("car"),
    van = vehicle("van", 1);
  const previous = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid => ({ "Actor.car": car, "Actor.van": van })[uuid] ?? previous?.(uuid) ?? null;
  try {
    await state.saveConflict(id, {
      ...state.getConflicts()[id],
      chase: { ...(state.getConflicts()[id].chase ?? {}), predator: "Actor.car", prey: "Actor.van" },
      pendingFuel: { round: 2, sides: ["predator", "prey"] }
    });
    // The van's charge fails: the car is charged and done, the van stays owed and marked as started.
    await assert.rejects(conflicts.settleFuel(id), /update lost/);
    let saved = state.getConflicts()[id];
    assert.ok(car.system.fuelUsed > 0);
    assert.deepEqual(saved.pendingFuel, { round: 2, sides: ["prey"], started: "prey" });
    // Next step finishes it: the started van is left to the GC to check, and the car is not charged again.
    const carUsed = car.system.fuelUsed;
    await conflicts.advanceConflict(id);
    saved = state.getConflicts()[id];
    assert.equal(saved.pendingFuel, undefined);
    assert.equal(car.system.fuelUsed, carUsed);
    assert.match(lastMessage(), /fuel for round 2 was interrupted/);
    // An owed charge that never started is made once.
    await state.saveConflict(id, { ...saved, pendingFuel: { round: 3, sides: ["prey"] } });
    await Promise.all([conflicts.settleFuel(id), conflicts.settleFuel(id)]);
    assert.ok(van.system.fuelUsed > 0);
    const vanUsed = van.system.fuelUsed;
    await conflicts.settleFuel(id);
    assert.equal(van.system.fuelUsed, vanUsed, "a settled round is not charged again");
    assert.equal(state.getConflicts()[id].pendingFuel, undefined);
    // A failed charge, then the chase ends from Manage: the owed fuel can still be settled from the row.
    car.fails = 1;
    await state.saveConflict(id, { ...state.getConflicts()[id], pendingFuel: { round: 4, sides: ["predator"] } });
    await assert.rejects(conflicts.settleFuel(id), /update lost/);
    await state.saveConflict(id, {
      ...state.getConflicts()[id],
      winner: "predator",
      step: "ended",
      crashed: "prey"
    });
    const row = conflicts.conflictRows().find(entry => entry.id === id);
    assert.equal(row.canAdvance, true, "Next step stays on the row while fuel is owed");
    await conflicts.advanceConflict(id);
    assert.equal(state.getConflicts()[id].pendingFuel, undefined);
    assert.equal(conflicts.conflictRows().find(entry => entry.id === id).canAdvance, false);
    await state.saveConflict(id, null);
  } finally {
    if (previous) globalThis.fromUuidSync = previous;
    else delete globalThis.fromUuidSync;
  }
});

test("a player's re-request never replaces hidden picks this GC cannot read", async () => {
  answer(
    { type: "chase", name: "Bridge", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const started = state.getConflicts()[id];
  await state.saveConflict(id, {
    ...started,
    predator: { ...started.predator, strategy: "redline" },
    prey: { ...started.prey, actorUuid: "Actor.runner" }
  });
  const sealed = structuredClone(game.settings.get("spycraft2", "conflicts")[id].sealed);
  assert.equal(sealed.predator, true);
  // The picks are in another browser: this one keeps none of them.
  const kept = game.settings.get("spycraft2", "conflictSecrets");
  await game.settings.set("spycraft2", "conflictSecrets", {});
  assert.equal(state.conflictPicksUnread(id), true);
  const runner = { uuid: "Actor.runner", type: "agent", testUserPermission: user => user.id === "p1" };
  const asked = [];
  const player = { id: "p1", name: "Pat", active: true, isGM: false, query: async name => void asked.push(name) };
  const previous = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid => (uuid === runner.uuid ? runner : null);
  try {
    await assert.rejects(conflicts.reaskStrategy({ id }, player), /not connected/);
    assert.deepEqual(asked, [], "no prompt is sent");
    assert.deepEqual(game.settings.get("spycraft2", "conflicts")[id].sealed, sealed, "and the mark stands");
    // With the picks readable again the prompt goes out, to that player, for that conflict.
    await game.settings.set("spycraft2", "conflictSecrets", kept);
    const sent = [];
    player.query = async (name, data) => {
      sent.push([name, data.conflictId]);
      return null;
    };
    assert.equal(await conflicts.reaskStrategy({ id }, player), true);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(sent, [["spycraft2.conflictStrategy", id]]);
    assert.equal(state.getConflicts()[id].predator.strategy, "redline");
  } finally {
    globalThis.fromUuidSync = previous;
    await state.saveConflict(id, null);
  }
});

test("a Strategy that arrives after its GC stopped waiting is locked in by the GC who leads now (#616)", async () => {
  answer(
    { type: "chase", name: "Bridge", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const started = state.getConflicts()[id];
  await state.saveConflict(id, { ...started, prey: { ...started.prey, actorUuid: "Actor.runner" } });
  const { availableStrategies } = await import("../module/rules/gc/conflict.mjs");
  const pick = availableStrategies(started, "prey").find(entry => entry.available && !entry.confirm).id;
  const player = { id: "p1", name: "Pat", active: true, isGM: false };
  const previous = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid =>
    uuid === "Actor.runner" ? { uuid, type: "agent", testUserPermission: user => user.id === "p1" } : null;
  const late = extra =>
    conflicts.lateStrategy({ id, side: "prey", round: started.round, strategy: pick, ...extra }, player);
  try {
    // The same checks as a choice made in time: the round, the side the player plays, and the Strategy itself.
    await assert.rejects(late({ round: started.round + 1 }), /already chosen/);
    await assert.rejects(late({ side: "predator" }), /you play no side/);
    await assert.rejects(late({ strategy: "no-such-strategy" }), /Choose an available Strategy/);
    await assert.rejects(
      conflicts.lateStrategy({ id: "gone", side: "prey", strategy: pick }, player),
      /conflict is over/
    );
    assert.equal(state.getConflicts()[id].prey.strategy, null, "a refused choice changes nothing");
    assert.equal(await late(), true);
    assert.equal(state.getConflicts()[id].prey.strategy, pick);
    // A second arrival for the same side (the first GC had it after all) is refused, not applied over the first.
    await assert.rejects(late(), /already chosen/);
  } finally {
    globalThis.fromUuidSync = previous;
    await state.saveConflict(id, null);
  }
});

test("a GC still waiting when the player's Strategy comes in as a late one is not asked to choose it again (#616)", async () => {
  answer({ type: "chase", name: "Quay", predator: "Agents", prey: "Courier" }, { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 });
  const id = await conflicts.startConflictDialog();
  const started = state.getConflicts()[id];
  await state.saveConflict(id, { ...started, predator: { ...started.predator, actorUuid: "Actor.hunter" } });
  const { availableStrategies } = await import("../module/rules/gc/conflict.mjs");
  const pick = availableStrategies(started, "predator").find(entry => entry.available && !entry.confirm).id;
  const notices = [];
  const player = {
    id: "p1",
    name: "Pat",
    active: true,
    isGM: false,
    // Chosen in the wait's last seconds: the choice goes in as a late one, and the query itself is answered with none.
    query: async (_name, data) => {
      await conflicts.lateStrategy({ id, side: data.side, round: data.round, strategy: pick }, player);
      return null;
    }
  };
  const previous = { fromUuidSync: globalThis.fromUuidSync, users: game.users, info: ui.notifications.info };
  globalThis.fromUuidSync = uuid =>
    uuid === "Actor.hunter" ? { uuid, type: "agent", testUserPermission: user => user.id === "p1" } : null;
  game.users = { ...previous.users, find: test => [player].find(test) };
  ui.notifications.info = text => notices.push(text);
  try {
    confirmAnswers.push(true);
    // No dialog answer is queued: a fallback choice on the GC's screen would fail this test as an unexpected dialog.
    const saved = await conflicts.advanceConflict(id);
    assert.equal(saved.predator.strategy, pick);
    assert.equal(state.getConflicts()[id].predator.strategy, pick);
    assert.ok(!notices.some(text => /did not choose/.test(text)), "the GC is not told the player did not choose");
  } finally {
    globalThis.fromUuidSync = previous.fromUuidSync;
    game.users = previous.users;
    ui.notifications.info = previous.info;
    await state.saveConflict(id, null);
  }
});

test("both sides answering their re-sent Strategy prompts at once are both kept", async () => {
  answer(
    { type: "chase", name: "Docks", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const started = state.getConflicts()[id];
  await state.saveConflict(id, {
    ...started,
    predator: { ...started.predator, actorUuid: "Actor.hunter" },
    prey: { ...started.prey, actorUuid: "Actor.runner" }
  });
  const { availableStrategies } = await import("../module/rules/gc/conflict.mjs");
  const preyPick = availableStrategies(started, "prey").find(entry => entry.available && !entry.confirm).id;
  const owners = { "Actor.hunter": "p1", "Actor.runner": "p2" };
  const previous = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid =>
    owners[uuid] ? { uuid, type: "agent", testUserPermission: user => user.id === owners[uuid] } : null;
  let release;
  const gate = new Promise(resolve => (release = resolve));
  const player = (userId, strategy) => ({
    id: userId,
    name: userId,
    active: true,
    isGM: false,
    query: async () => {
      await gate;
      return { strategy, confirmOther: false };
    }
  });
  try {
    await conflicts.reaskStrategy({ id, side: "predator" }, player("p1", "redline"));
    await conflicts.reaskStrategy({ id, side: "prey" }, player("p2", preyPick));
    release();
    for (let i = 0; i < 50 && state.getConflicts()[id].step !== "check"; i++)
      await new Promise(resolve => setTimeout(resolve, 5));
    const both = state.getConflicts()[id];
    assert.deepEqual([both.step, both.predator.strategy, both.prey.strategy], ["check", "redline", preyPick]);
  } finally {
    globalThis.fromUuidSync = previous;
    await state.saveConflict(id, null);
  }
});

test("a GC's Strategy choice is locked into the conflict as it stands, not as it was when the dialog opened", async () => {
  answer(
    { type: "chase", name: "Tunnel", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  const started = state.getConflicts()[id];
  // While the GC's dialog for the Predator is open, the Predator's own player sends a Strategy.
  const sneakIn = async () => {
    await state.saveConflict(id, { ...started, predator: { ...started.predator, strategy: "redline" } });
    return { strategy: "redline", confirmOther: false };
  };
  answer(sneakIn);
  try {
    await conflicts.advanceConflict(id);
    const now = state.getConflicts()[id];
    assert.deepEqual(
      [now.step, now.predator.strategy, now.prey.strategy],
      ["strategies", "redline", null],
      "a side already chosen is not chosen again"
    );
    // The other side's Strategy arriving meanwhile does not refuse the GC's choice: both are in, and revealed.
    const { availableStrategies } = await import("../module/rules/gc/conflict.mjs");
    const preyPick = availableStrategies(now, "prey").find(entry => entry.available && !entry.confirm).id;
    await state.saveConflict(id, started);
    answer(async () => {
      await state.saveConflict(id, { ...started, prey: { ...started.prey, strategy: preyPick } });
      return { strategy: "redline", confirmOther: false };
    });
    await conflicts.advanceConflict(id);
    const both = state.getConflicts()[id];
    assert.deepEqual([both.step, both.predator.strategy, both.prey.strategy], ["check", "redline", preyPick]);
  } finally {
    await state.saveConflict(id, null);
  }
});

test("a chase Strategy can be chosen privately on the player's screen", async () => {
  answer(
    { type: "chase", name: "Alley", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const id = await conflicts.startConflictDialog();
  await state.saveConflict(id, {
    ...state.getConflicts()[id],
    predator: { ...state.getConflicts()[id].predator, actorUuid: "Actor.runner" }
  });
  const runner = { uuid: "Actor.runner", type: "agent", testUserPermission: user => user.id === "p1" };
  const asked = [];
  const player = {
    id: "p1",
    name: "Pat",
    active: true,
    isGM: false,
    query: async (name, data) => {
      asked.push([name, data.choices.map(choice => choice.id)]);
      return { strategy: "redline", confirmOther: false };
    }
  };
  const previous = { fromUuidSync: globalThis.fromUuidSync, users: game.users };
  globalThis.fromUuidSync = uuid => (uuid === runner.uuid ? runner : null);
  game.users = { ...previous.users, find: test => [player].find(test) };
  try {
    confirmAnswers.push(true);
    await conflicts.advanceConflict(id);
    assert.equal(asked[0][0], "spycraft2.conflictStrategy");
    assert.ok(asked[0][1].includes("redline"));
    assert.equal(state.getConflicts()[id].predator.strategy, "redline");
    // A side with no player is chosen on the GC's screen, and only a GC's request is answered.
    assert.equal(conflicts.strategyPlayer(state.getConflicts()[id], "prey"), null);
    const { answerStrategyQuery } = await import("../module/apps/conflict-choice.mjs");
    assert.equal(
      await answerStrategyQuery({ title: "x", choices: [{ id: "redline" }] }, { user: { isGM: false } }),
      null
    );
  } finally {
    globalThis.fromUuidSync = previous.fromUuidSync;
    game.users = previous.users;
  }
  answer({ action: "remove", lead: 5 });
  await conflicts.manageConflict(id);
});

test("reference tools: security device, hazards, events, possessions", async () => {
  dice(11);
  answer({ id: "acid-jet", pr: 5, action: "trap", target: 10, save: 20 });
  dice(3, 3, 3, 3, 3);
  diceQueue.shift();
  await tables.securityDeviceDialog();
  assert.match(lastMessage(), /Reflex save DC 15: saved/);
  assert.match(lastMessage(), /= 15 → <b>7<\/b>/);
  answer({ hazard: "", fury: "Earthquake", cost: 1 });
  await tables.hazardLookupDialog();
  assert.match(lastMessage(), /Tremor/);
  answer({ id: "wanted" });
  await tables.eventReferenceDialog();
  assert.match(lastMessage(), /Wanted/);
  dice(20);
  answer({ id: "random-possessions-minion", count: 1 });
  await tables.randomPossessionsDialog();
  assert.equal((lastMessage().match(/20: /g) ?? []).length, 2, "the printed overlap at 20 yields both rows");
});

test("console context summarises everything without throwing", async () => {
  const context = consoleContext();
  assert.equal(context.mission.threatLevel, 6);
  assert.equal(context.mission.caliberLabel, "III");
  assert.equal(context.xp.earned, 625, "the promoted guard counts 300 for its scene");
  assert.equal(context.dice.expected, 10);
  assert.equal(context.scene.dramatic, false);
  assert.ok(Array.isArray(context.conflicts));
  if (process.env.GC_CONTEXT_OUT)
    (await import("node:fs")).writeFileSync(process.env.GC_CONTEXT_OUT, JSON.stringify(context));
});

test("the console lists open rolls and narrates the ones their players marked done", async () => {
  const { happyMark } = await import("../module/rules/narration.mjs");
  const prior = { messages: game.messages, fromUuidSync: globalThis.fromUuidSync };
  const narrated = [];
  const actor = {
    finishCheck: async (message, options) => {
      narrated.push([message.id, options.narrate]);
      return true;
    }
  };
  const base = {
    checkKind: "skill",
    actorUuid: "Actor.a",
    rawTotal: 12,
    effectiveTotal: 12,
    naturalDie: 10,
    threat: 20,
    error: 1,
    baseFlavor: "<b>Bluff</b> check"
  };
  const card = (id, patch = {}, extra = {}) => ({
    id,
    speaker: { alias: "Ada" },
    flags: { spycraft2: { ...base, ...patch } },
    ...extra
  });
  const marked = (id, patch = {}, extra = {}) => {
    const message = card(id, patch, extra);
    message.flags.spycraft2.happy = happyMark(message.flags.spycraft2);
    return message;
  };
  const messages = [
    card("narrated", { resolved: true }),
    card("open"),
    marked("done"),
    // Marked done, but still asking something: a spend waiting, a threat to confirm, or an attack's own steps.
    marked("waiting", { secretBoostRequests: { r: { input: { count: 1 }, userId: "p", at: 1 } } }),
    marked("threat", { naturalDie: 20 }),
    marked("attack", { checkKind: "attack" }),
    card("secret", {}, { blind: true })
  ];
  try {
    game.messages = messages;
    globalThis.fromUuidSync = () => actor;
    const { rows, ready } = consoleContext().openRolls;
    assert.deepEqual(
      rows.map(row => row.id),
      ["secret", "attack", "threat", "waiting", "done", "open"]
    );
    assert.equal(rows.find(row => row.id === "done").what, "Bluff check");
    assert.equal(rows.find(row => row.id === "secret").blind, true);
    assert.equal(rows.find(row => row.id === "waiting").waiting, true);
    assert.equal(ready, 1);
    assert.equal(await narrateDoneRolls(messages), 1);
    assert.deepEqual(narrated, [["done", true]]);
  } finally {
    game.messages = prior.messages;
    globalThis.fromUuidSync = prior.fromUuidSync;
  }
});

test("open rolls read entities, honour the scan bound, and a failed narration is reported, not fatal", async () => {
  const { happyMark, openRolls } = await import("../module/rules/narration.mjs");
  const prior = { messages: game.messages, fromUuidSync: globalThis.fromUuidSync, warn: ui.notifications?.warn };
  const base = {
    checkKind: "skill",
    actorUuid: "Actor.a",
    rawTotal: 12,
    effectiveTotal: 12,
    naturalDie: 10,
    threat: 20,
    error: 1
  };
  const marked = (id, patch = {}) => {
    const message = { id, speaker: { alias: "Ada" }, flags: { spycraft2: { ...base, ...patch } } };
    message.flags.spycraft2.happy = happyMark(message.flags.spycraft2);
    return message;
  };
  const messages = [
    marked("old"),
    marked("pool", { requiredBonusPoolId: "pool" }),
    marked("spent", { requiredBonusPoolId: "pool", requiredBonusSpent: true }),
    marked("confirmed", { naturalDie: 20, successConfirmed: true, baseFlavor: "Search &amp; Seize&#33;" }),
    marked("broken")
  ];
  assert.deepEqual(
    openRolls(messages, { scan: 3 }).map(row => row.id),
    ["broken", "confirmed", "spent"],
    "only the newest cards are scanned"
  );
  const hacker = { system: { inheritedClassChoices: [{ name: "Hacker: ’L337", ownerClass: "soldier" }] } };
  const rows = openRolls(messages, { actorOf: () => ({ system: {} }) });
  assert.equal(
    openRolls([marked("hack", { skillKey: "computers" })], { actorOf: () => hacker })[0].ready,
    false,
    "a class feature's automatic success still asks the GC"
  );
  assert.equal(openRolls([marked("lost")], { actorOf: () => null })[0].ready, false, "a card whose actor is gone");
  assert.equal(rows.find(row => row.id === "confirmed").what, "Search & Seize!");
  assert.equal(rows.find(row => row.id === "confirmed").ready, true, "a confirmed threat asks nothing more");
  assert.equal(rows.find(row => row.id === "pool").ready, false);
  assert.equal(rows.find(row => row.id === "spent").ready, true, "a pool spent out no longer holds the card");
  const asked = marked("asked", {
    naturalDie: 20,
    successConfirmed: true,
    threatConfirmed: true,
    criticalRequest: { state: "waiting", expiresAt: Date.now() + 60000, userId: "p" }
  });
  const [askedRow] = openRolls([asked], { actorOf: () => ({ system: {} }) });
  assert.equal(askedRow.critical, true, "the roller's critical request is shown");
  assert.equal(askedRow.ready, false, "and holds the card until the GC reviews it");
  asked.flags.spycraft2.criticalRequest.expiresAt = Date.now() - 1;
  assert.equal(openRolls([asked], { actorOf: () => ({ system: {} }) })[0].critical, false, "an expired one is not");
  const warned = [];
  try {
    game.messages = messages;
    ui.notifications.warn = text => warned.push(text);
    globalThis.fromUuidSync = () => ({
      finishCheck: async message => {
        if (message.id === "broken") throw new Error("write refused");
        return true;
      }
    });
    const quiet = console.error;
    console.error = () => {};
    try {
      assert.equal(await narrateDoneRolls(messages), 3, "the others are still narrated");
    } finally {
      console.error = quiet;
    }
    assert.equal(warned.length, 1);
  } finally {
    game.messages = prior.messages;
    globalThis.fromUuidSync = prior.fromUuidSync;
    ui.notifications.warn = prior.warn;
  }
});

test("the done-rolls count covers every ready card, and a mark taken back mid-batch is respected", async () => {
  const { happyMark } = await import("../module/rules/narration.mjs");
  const prior = { messages: game.messages, fromUuidSync: globalThis.fromUuidSync };
  const base = {
    checkKind: "skill",
    actorUuid: "Actor.a",
    rawTotal: 12,
    effectiveTotal: 12,
    naturalDie: 10,
    threat: 20,
    error: 1
  };
  const messages = Array.from({ length: 14 }, (_, index) => {
    const message = { id: `r${index}`, speaker: { alias: "Ada" }, flags: { spycraft2: { ...base } } };
    message.flags.spycraft2.happy = happyMark(message.flags.spycraft2);
    return message;
  });
  const narrated = [];
  try {
    game.messages = messages;
    globalThis.fromUuidSync = () => ({
      finishCheck: async message => {
        narrated.push(message.id);
        // While the newest card is narrated, the player of the oldest takes the done mark back.
        if (message.id === "r13") delete messages[0].flags.spycraft2.happy;
        return true;
      }
    });
    const { rows, ready } = consoleContext().openRolls;
    assert.equal(rows.length, 12);
    assert.equal(consoleContext().openRolls.total, 14, "the heading counts every open roll, not only those shown");
    assert.equal(ready, 14);
    assert.equal(await narrateDoneRolls(messages), 13);
    assert.ok(!narrated.includes("r0"));
  } finally {
    game.messages = prior.messages;
    globalThis.fromUuidSync = prior.fromUuidSync;
  }
});

test("showing an open roll that the chat log no longer holds opens it in its own window", async () => {
  const { showOpenRoll } = await import("../module/apps/gc/console-actions.mjs");
  const message = { id: "gone" };
  const prior = {
    messages: game.messages,
    apps: foundry.applications.sidebar?.apps,
    sidebar: ui.sidebar,
    document: globalThis.document,
    CSS: globalThis.CSS
  };
  const opened = [];
  const steps = [];
  try {
    game.messages = { get: id => (id === "gone" ? message : undefined) };
    foundry.applications.sidebar ??= {};
    foundry.applications.sidebar.apps = {
      ...prior.apps,
      ChatPopout: class {
        constructor(options) {
          this.options = options;
        }
        async render() {
          opened.push(this.options.message.id);
        }
      }
    };
    ui.sidebar = { expanded: false, toggleExpanded: () => steps.push("expand"), changeTab: tab => steps.push(tab) };
    globalThis.document = { querySelector: () => null };
    globalThis.CSS ??= { escape: text => text };
    assert.equal(await showOpenRoll("gone"), true);
    assert.deepEqual(opened, ["gone"]);
    assert.deepEqual(steps, ["expand", "chat"]);
    assert.equal(await showOpenRoll("missing"), false);
    // A chat search hides the log: the card is there but not shown, so it opens in its own window as well.
    let scrolled = false;
    globalThis.document = {
      querySelector: () => ({ checkVisibility: () => false, scrollIntoView: () => (scrolled = true) })
    };
    await showOpenRoll("gone");
    assert.deepEqual(opened, ["gone", "gone"]);
    assert.equal(scrolled, false);
  } finally {
    game.messages = prior.messages;
    foundry.applications.sidebar.apps = prior.apps;
    ui.sidebar = prior.sidebar;
    globalThis.document = prior.document;
    globalThis.CSS = prior.CSS;
  }
});

test("the console starts a fight with the selected tokens and adds late arrivals once", async () => {
  const { addSelectedToFight } = await import("../module/apps/gc/combat.mjs");
  const previous = { canvas: globalThis.canvas, Combat: CONFIG.Combat, combats: game.combats };
  const created = [];
  const fight = {
    scene: { id: "s1" },
    active: true,
    combatants: [],
    async createEmbeddedDocuments(type, rows) {
      created.push(...rows);
      this.combatants.push(...rows);
      return rows;
    }
  };
  CONFIG.Combat = { documentClass: { create: async () => fight } };
  game.combats = [];
  const token = id => ({ document: { id, name: `Token ${id}`, actorId: "guard", hidden: false } });
  try {
    globalThis.canvas = { scene: { id: "s1" }, tokens: { controlled: [] } };
    warnings.length = 0;
    assert.equal(await addSelectedToFight(), false, "nothing selected");
    assert.match(warnings.at(-1), /Select the tokens/);
    globalThis.canvas.tokens.controlled = [token("t1"), token("t2")];
    assert.equal(await addSelectedToFight(), fight);
    assert.deepEqual(
      created.map(row => row.tokenId),
      ["t1", "t2"]
    );
    game.combats = [fight];
    globalThis.canvas.tokens.controlled = [token("t2"), token("t3")];
    await addSelectedToFight();
    assert.deepEqual(
      created.map(row => row.tokenId),
      ["t1", "t2", "t3"],
      "a token already in the fight is not added twice"
    );
  } finally {
    globalThis.canvas = previous.canvas;
    CONFIG.Combat = previous.Combat;
    game.combats = previous.combats;
  }
});

test("Undo after Add NPC takes the placed tokens and their combatants off, and nothing else", async () => {
  const { applyUndo } = await import("../module/apps/undo.mjs");
  const deleted = [];
  const holder = (type, ids) => ({
    get: id => (ids.includes(id) ? { id } : null),
    ids
  });
  const scene = {
    tokens: holder("Token", ["t1", "t2", "keep"]),
    deleteEmbeddedDocuments: async (type, ids) => deleted.push([type, ids])
  };
  const fight = {
    combatants: holder("Combatant", ["c1"]),
    deleteEmbeddedDocuments: async (type, ids) => deleted.push([type, ids])
  };
  const previous = { scenes: game.scenes, combats: game.combats };
  game.scenes = { get: id => (id === "s1" ? scene : null) };
  game.combats = Object.assign([fight], { get: id => (id === "f1" ? fight : null) });
  try {
    const flags = {
      spycraft2: {
        undo: {
          label: "Placed 2 copies of Guard",
          entries: [],
          placedTokens: { scene: "s1", ids: ["t1", "t2", "gone"], combat: "f1", combatants: ["c1", "c9"] }
        }
      }
    };
    await applyUndo({ id: "placed", author: game.user, flags, update: async () => null });
    assert.deepEqual(deleted, [
      ["Combatant", ["c1"]],
      ["Token", ["t1", "t2"]]
    ]);
  } finally {
    game.scenes = previous.scenes;
    game.combats = previous.combats;
  }
});

test("the acting block names damage only when its newest card is damage nobody applied", async () => {
  const { pendingDamageTarget } = await import("../module/apps/gc/console-turn.mjs");
  const previous = game.messages;
  const combatant = { tokenId: "t1", actor: { id: "guard" } };
  const card = flags => ({ speaker: { token: "t1" }, flags: { spycraft2: flags } });
  try {
    game.messages = [card({ checkKind: "attack" })];
    assert.equal(pendingDamageTarget(combatant), "", "an attack card is not damage");
    game.messages = [card({ checkKind: "damage", damageApplied: { a: { amount: 4 } }, superseded: true })];
    assert.equal(pendingDamageTarget(combatant), "", "a replaced card is passed over");
    game.messages = [card({ checkKind: "damage" }), { speaker: { token: "t1" }, flags: {} }];
    assert.equal(pendingDamageTarget(combatant), "", "only the newest card counts");
    // Several targeted tokens: those already hit on the card drop out, and none left means nothing pending.
    const a = { uuid: "Actor.ta", name: "Guard A", type: "npc", isOwner: true };
    const b = { uuid: "Actor.tb", name: "Guard B", type: "npc", isOwner: true };
    const keepTargets = game.user.targets;
    game.user.targets = new Set([{ actor: a }, { actor: b }]);
    try {
      game.messages = [card({ checkKind: "damage" })];
      assert.equal(pendingDamageTarget(combatant), "2 targets");
      game.messages = [card({ checkKind: "damage", damageAppliedBy: { x: { targetUuid: "Actor.ta" } } })];
      assert.equal(pendingDamageTarget(combatant), "Guard B");
      game.messages = [
        card({ checkKind: "damage", damageAppliedBy: { x: { targetUuid: "Actor.ta" }, y: { targetUuid: "Actor.tb" } } })
      ];
      assert.equal(pendingDamageTarget(combatant), "", "every target already took the damage");
    } finally {
      game.user.targets = keepTargets;
    }
  } finally {
    game.messages = previous;
  }
});

test("each view has one filled button, chosen from the state", async () => {
  const { primaryAction } = await import("../module/apps/gc/console-view.mjs");
  const base = { checklistShown: false, missionActive: true, missionEnded: false, diceCurrent: true, combat: null };
  assert.equal(primaryAction({ ...base, view: "prep", checklistShown: true }), "checklist");
  assert.equal(primaryAction({ ...base, view: "prep", missionActive: false }), "startMission");
  assert.equal(primaryAction({ ...base, view: "prep" }), "editMission");
  assert.equal(primaryAction({ ...base, view: "prep", missionActive: false, missionEnded: true }), "planNextMission");
  assert.equal(primaryAction({ ...base, view: "play", diceCurrent: false }), "beginSession");
  assert.equal(primaryAction({ ...base, view: "play" }), "nextScene");
  assert.equal(primaryAction({ ...base, view: "play", combat: { started: false, npcUnrolled: 2 } }), "groupInitiative");
  // Only agents left to roll: the NPC buttons are disabled, so Begin combat is the primary, not a dead button.
  assert.equal(primaryAction({ ...base, view: "play", combat: { started: false, npcUnrolled: 0 } }), "nextTurn");
  assert.equal(primaryAction({ ...base, view: "wrap", combat: { started: true } }), "nextTurn");
  assert.equal(primaryAction({ ...base, view: "wrap" }), "endMission");
  assert.equal(primaryAction({ ...base, view: "wrap", missionActive: false, missionEnded: true }), "missionReport");
});

test("an acting button drawn for one combatant does nothing once the turn has moved", async () => {
  const calls = [];
  const acting = { id: "c2", name: "Colonel Dragan", actor: { uuid: "Actor.d", items: { get: () => null } } };
  const previous = game.combat;
  game.combat = { started: true, combatant: acting, nextTurn: () => calls.push("next") };
  try {
    const warned = [];
    const keep = ui.notifications.warn;
    ui.notifications.warn = message => warned.push(message);
    await CONSOLE_ACTIONS.actingDelay({ detail: 1 }, { dataset: { combatant: "c1" } }, { render: () => null });
    ui.notifications.warn = keep;
    assert.deepEqual(warned, ["The turn has moved to Colonel Dragan; nothing was done."]);
  } finally {
    game.combat = previous;
  }
});

test("the console picks Prep, Play or Wrap-up from the state and keeps the GC's choice for that state", async () => {
  const { consoleView, firstSessionChecklist } = await import("../module/apps/gc/console.mjs");
  assert.equal(consoleView("planning"), "prep");
  assert.equal(consoleView("active"), "play");
  assert.equal(consoleView("combat"), "play");
  assert.equal(consoleView("ended"), "wrap");
  assert.equal(consoleView("active", { view: "prep", state: "active" }), "prep");
  assert.equal(consoleView("combat", { view: "prep", state: "active" }), "play", "a fight brings Play back");
  assert.equal(consoleView("active", { view: "nonsense", state: "active" }), "play");
  assert.equal(
    consoleView("combat", { view: "prep", state: "combat", key: "fight1" }, "fight2"),
    "play",
    "a choice made in one fight does not hide Combat in the next"
  );
  assert.equal(consoleView("combat", { view: "prep", state: "combat", key: "fight1" }, "fight1"), "prep");
  const context = consoleContext();
  assert.equal(context.view, "play");
  assert.equal(context.hiddenSections.combat, false);
  assert.equal(context.hiddenSections.campaign, true);
  assert.match(context.status.dice, /left of 10|none until Begin session/);
  assert.equal(context.status.missionState, "active");

  const blank = firstSessionChecklist({ mission: { objectives: [] }, diceCurrent: false, npcActors: 0 });
  assert.deepEqual([blank.done, blank.total, blank.complete], [0, 6, false]);
  assert.equal(blank.steps.find(step => step.next).id, "mission");
  const ready = firstSessionChecklist({
    mission: { name: "Cold Open", objectives: [{}], active: true },
    diceCurrent: true,
    npcActors: 2,
    combatSeen: false
  });
  assert.equal(ready.steps.find(step => step.next).id, "combat");
  assert.equal(
    firstSessionChecklist({
      ...{ mission: { name: "x", objectives: [{}], ended: true } },
      diceCurrent: true,
      npcActors: 1,
      combatSeen: true
    }).complete,
    true
  );
});

test("only an attacked agent's owner is offered the opponent critical-miss request", async () => {
  const { opponentCriticalPayer } = await import("../module/apps/gc/npc-card-dice.mjs");
  const previous = globalThis.fromUuidSync;
  const payer = { uuid: "Actor.player", type: "agent", testUserPermission: user => user.id === "owner" };
  const attacker = { uuid: "Actor.npc", type: "npc", isOwner: false };
  globalThis.fromUuidSync = uuid => (uuid === payer.uuid ? payer : uuid === attacker.uuid ? attacker : null);
  const check = {
    checkKind: "attack",
    actorUuid: attacker.uuid,
    errorConfirmed: true,
    attackResolution: { targetUuid: payer.uuid }
  };
  try {
    assert.equal(opponentCriticalPayer(check, { id: "owner" }), payer);
    assert.equal(opponentCriticalPayer(check, { id: "bystander" }), null);
    assert.equal(opponentCriticalPayer({ ...check, criticalFailure: true }, { id: "owner" }), null);
    assert.equal(opponentCriticalPayer({ ...check, resolved: true }, { id: "owner" }), null);
    const { targetResponseControls } = await import("../module/apps/target-response.mjs");
    const controls = targetResponseControls({ message: { uuid: "ChatMessage.error" }, check, user: { id: "owner" } });
    assert.equal(controls[0].key, "opponentCritical");
    assert.equal(controls[0].label, "Ask the GC to activate this critical miss");
    assert.match(controls[0].hint, /your own action dice/);
  } finally {
    globalThis.fromUuidSync = previous;
  }
});

test("an asked critical miss shows as asked and cannot be sent twice while the GC reviews it", async () => {
  const { askOpponentCritical, opponentCriticalControls } = await import("../module/apps/gc/npc-card-dice.mjs");
  const relay = await import("../module/apps/gc-relay.mjs");
  const previous = { fromUuidSync: globalThis.fromUuidSync, game: globalThis.game, document: globalThis.document };
  const payer = { uuid: "Actor.player", type: "agent", testUserPermission: user => user.id === "owner" };
  const attacker = { uuid: "Actor.npc", type: "npc", name: "Guard", isOwner: false };
  globalThis.fromUuidSync = uuid => (uuid === payer.uuid ? payer : uuid === attacker.uuid ? attacker : null);
  const copies = [0, 1].map(() => ({
    disabled: false,
    textContent: "Ask the GC to activate this critical miss",
    setAttribute() {}
  }));
  globalThis.document = { querySelectorAll: () => copies };
  const redrawn = [];
  const previousUi = globalThis.ui,
    previousFoundry = globalThis.foundry;
  globalThis.ui = { ...previousUi, chat: { updateMessage: () => redrawn.push("log") } };
  const popout = { message: { id: "error" }, rendered: true, render: () => redrawn.push("popout") };
  globalThis.foundry = {
    ...previousFoundry,
    applications: { ...previousFoundry?.applications, instances: new Map([["p", popout]]) }
  };
  let answer;
  const sent = [];
  globalThis.game = {
    ...previous.game,
    user: { id: "owner", isGM: false, can: () => true },
    users: {
      activeGM: {
        query: (_name, data) => {
          sent.push(data.action);
          return new Promise(resolve => (answer = resolve));
        }
      }
    }
  };
  const check = { checkKind: "attack", actorUuid: attacker.uuid, errorConfirmed: true };
  check.attackResolution = { targetUuid: payer.uuid };
  const message = { id: "error", uuid: "ChatMessage.error", flags: { spycraft2: check } };
  try {
    const first = askOpponentCritical(message, attacker, payer, "Ask the GC to activate this critical miss");
    assert.ok(
      copies.every(copy => copy.disabled && copy.textContent.startsWith("Asked the GC")),
      "every copy says asked"
    );
    const [asked] = opponentCriticalControls({ actor: attacker, check, message, user: { id: "owner" } });
    assert.match(asked.label, /^Asked the GC/);
    assert.ok(asked.disabled, "a redrawn copy stays disabled while the GC reviews");
    assert.equal(await askOpponentCritical(message, attacker, payer), null, "a second press sends nothing");
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(sent.length, 1);
    answer?.({ ok: true, value: null });
    await first.catch(() => null);
    assert.deepEqual(redrawn, ["log", "popout"], "every copy is drawn again, with its action, once the GC answers");
    // The GC's mark on the card keeps it asked after a reload, until it runs out.
    check.opponentCriticalAsk = { userId: "owner", payerUuid: payer.uuid, expiresAt: Date.now() + 60000 };
    const [reloaded] = opponentCriticalControls({ actor: attacker, check, message, user: { id: "owner" } });
    assert.match(reloaded.label, /^Asked the GC/);
    assert.ok(reloaded.disabled);
    assert.equal(await askOpponentCritical(message, attacker, payer), null, "nothing is sent while it is marked");
    check.opponentCriticalAsk.expiresAt = Date.now() - 1;
    const [lapsed] = opponentCriticalControls({ actor: attacker, check, message, user: { id: "owner" } });
    assert.equal(lapsed.label, "Ask the GC to activate this critical miss");
  } finally {
    globalThis.ui = previousUi;
    globalThis.foundry = previousFoundry;
    Object.assign(globalThis, previous);
    void relay;
  }
});

test("a paid error's Count loss catches up once from its card and stays in its fight and round", async () => {
  const { catchUpCriticalMiss } = await import("../module/apps/gc/combat.mjs");
  const fight = makeCombat([["guard", guard, 15, false]]);
  const before = { combat: game.combat, combats: game.combats };
  game.combat = fight;
  game.combats = [fight];
  fight.combatant.testUserPermission = user => user.isGM === true;
  const message = {
    uuid: "ChatMessage.error",
    author: { id: "gc", isGM: true },
    flags: {
      spycraft2: {
        actorUuid: guard.uuid,
        criticalFailure: true,
        criticalActivation: { kind: "failure", cost: 2, initiativeContext: { id: fight.id, round: fight.round } }
      }
    }
  };
  try {
    await catchUpCriticalMiss(message);
    await catchUpCriticalMiss(message);
    const modifiers = fight.combatant.flags.spycraft2.fluid.modifiers;
    assert.equal(modifiers.length, 1);
    assert.equal(modifiers[0].amount, -4);
    assert.equal(modifiers[0].sourceUuid, message.uuid);
    fight.round++;
    assert.equal(await catchUpCriticalMiss(message), false);
    assert.equal(modifiers.length, 1);
  } finally {
    game.combat = before.combat;
    game.combats = before.combats;
  }
});

test("a paid error's card costs Count only when a GC or an owner of the named actor wrote it", async () => {
  const { catchUpCriticalMiss } = await import("../module/apps/gc/combat.mjs");
  const fight = makeCombat([["guard", guard, 15, false]]);
  const before = { combat: game.combat, combats: game.combats };
  game.combat = fight;
  game.combats = [fight];
  const combatant = fight.combatant,
    owners = new Set(["owner"]),
    asked = [];
  // Foundry's own test, asked about a named user: a GC owns everything, anyone else needs the actor's ownership.
  combatant.testUserPermission = (user, level) => {
    asked.push([user.id, level]);
    return user.isGM === true || owners.has(user.id);
  };
  const card = (id, author) => ({
    uuid: `ChatMessage.${id}`,
    author,
    flags: {
      spycraft2: {
        actorUuid: guard.uuid,
        criticalFailure: true,
        criticalActivation: { kind: "failure", cost: 1, initiativeContext: { id: fight.id, round: fight.round } }
      }
    }
  });
  const recorded = () => (combatant.flags.spycraft2?.fluid?.modifiers ?? []).map(entry => entry.sourceUuid);
  try {
    // The GC running the catch-up controls every combatant, so that cannot be what lets a card through.
    assert.equal(combatant.isOwner, true);
    assert.equal(await catchUpCriticalMiss(card("stranger", { id: "stranger", isGM: false })), false);
    assert.deepEqual(recorded(), [], "a player who does not own the actor costs it nothing");
    assert.deepEqual(asked, [["stranger", "OWNER"]], "the question is asked about the card's author");
    assert.equal(await catchUpCriticalMiss(card("orphan", null)), false);
    assert.equal(await catchUpCriticalMiss(card("unsigned", undefined)), false);
    assert.deepEqual(recorded(), [], "a card with no author costs nothing");
    assert.equal(asked.length, 1, "a missing author is never put to the permission test");
    await catchUpCriticalMiss(card("owner", { id: "owner", isGM: false }));
    assert.deepEqual(recorded(), ["ChatMessage.owner"], "the roller's own card still counts");
    await catchUpCriticalMiss(card("gc", { id: "gc", isGM: true }));
    assert.deepEqual(recorded(), ["ChatMessage.owner", "ChatMessage.gc"], "a GC's card still counts");
    // Ownership is read when the catch-up runs, not when the card was posted.
    owners.delete("owner");
    assert.equal(await catchUpCriticalMiss(card("former", { id: "owner", isGM: false })), false);
    assert.equal(recorded().length, 2);
  } finally {
    game.combat = before.combat;
    game.combats = before.combats;
  }
});

test("the Console passes the acting NPC's action budget so Autofire Basics can offer half-action Cover Fire", async () => {
  const { attackWith } = await import("../module/apps/gc/console-turn.mjs");
  let options;
  const actor = makeActor("budget", "npc", npcSystem(), {
    items: { get: () => ({ id: "rifle", type: "weapon" }) },
    rollAttack: async (_item, input) => {
      options = input;
      return null;
    }
  });
  const fight = makeCombat([["budget", actor, 15, false]]);
  await attackWith(actor, "rifle", null, fight.combatant);
  assert.equal(options.turnHalfActionsLeft, 2);
});

test("a down combatant has no console attacks or readied action, even without the defeated mark", async () => {
  const { actingBlock, attackWith, readiedRows } = await import("../module/apps/gc/console-turn.mjs");
  for (const state of ["unconscious", "dead", "dying", "sleeping"]) {
    let rolls = 0;
    const actor = makeActor("down", "npc", npcSystem(), {
      statuses: new Set([state]),
      rollAttack: async () => {
        rolls++;
      }
    });
    const fight = makeCombat([["down", actor, 15, false]]);
    fight.combatant.isDefeated = false;
    const block = actingBlock(fight);
    assert.equal(block.defeated, true, state);
    assert.deepEqual(block.weapons, []);
    assert.match(block.halfActions, /Unable to act/);
    assert.deepEqual(readiedRows(fight), []);
    await attackWith(actor, "weapon", null, fight.combatant);
    assert.equal(rolls, 0);
  }
});

test("the Combat section names the acting combatant, words each row and finds the mobs", async () => {
  const turnTools = await import("../module/apps/gc/console-turn.mjs");
  const twin = makeActor("guard", "npc", npcSystem(), { name: "Guard" });
  const fight = makeCombat([
    ["h", actors.get("a1"), 22, true],
    ["g1", guard, 15, false],
    ["g2", twin, 15, false],
    ["b", boss, null, false]
  ]);
  fight.combatants.get("g2").isDefeated = false;
  const acting = turnTools.actingBlock(fight);
  assert.equal(acting.name, "a1");
  assert.equal(acting.halfActions, "2 half actions left");
  assert.equal(acting.npc, false);
  // The combat outcomes the sheets offer, each settled by a function of that name (U2).
  assert.deepEqual(
    acting.outcomes.map(row => row.step),
    turnTools.ACTING_OUTCOMES.map(([step]) => step)
  );
  for (const [step, , load] of turnTools.ACTING_OUTCOMES) assert.equal(typeof (await load())[step], "function", step);
  const rows = turnTools.combatRows(fight);
  assert.deepEqual(
    rows.map(row => [row.id, row.count, row.current]),
    [
      ["h", "Count 22", true],
      ["g1", "Count 15", false],
      ["g2", "Count 15", false],
      ["b", "not rolled", false]
    ]
  );
  // Two combatants named alike are numbered in turn order; a unique name stays as it is.
  assert.deepEqual(
    rows.map(row => row.name),
    ["a1", "Guard #1", "Guard #2", fight.combatants.get("b").name]
  );
  const mobs = turnTools.mobGroups(fight);
  assert.deepEqual(
    mobs.map(group => [group.key, group.count]),
    [["guard", 2]]
  );
  fight.combatants.get("g2").isDefeated = true;
  assert.equal(turnTools.mobGroups(fight).length, 0, "one standing guard is not a mob");
  assert.match(turnTools.combatRows(fight)[2].notes, /defeated/);
  // Every condition shows on the row, once each; the defeated mark is not said twice (XG1-10).
  const keptStatuses = twin.statuses;
  twin.statuses = new Set(["stunned", "prone", "flat-footed", "dead"]);
  assert.deepEqual(
    turnTools.combatRows(fight)[2].tags.map(tag => [tag.text, tag.tone]),
    [
      ["defeated", "bad"],
      ["flat-footed", "warn"],
      ["stunned", "warn"],
      ["prone", "warn"]
    ]
  );
  twin.statuses = keptStatuses;
  assert.deepEqual(turnTools.shareTargets(["a", "b", "c"], ["x", "y"]), [
    ["a", "x"],
    ["b", "y"],
    ["c", "x"]
  ]);
  assert.deepEqual(turnTools.shareTargets(["a"], []), []);
  // One Next for the group: the turn moves on until it leaves the mob.
  fight.combatants.get("g2").isDefeated = false;
  fight.turn = 1;
  fight.nextTurn = async function () {
    this.turn++;
  };
  assert.equal(await turnTools.passGroup(fight, [fight.combatants.get("g1"), fight.combatants.get("g2")]), 2);
  assert.equal(fight.combatant.id, "b"); // Off the group's own turn the mob does not attack.
  assert.ok(!(await turnTools.mobAttackDialog(fight, "guard")), "the turn is someone else's");
  // Weapons are matched by item, and a member who lacks the weapon is named.
  const knife = { id: "w1", name: "Knife", type: "weapon", system: { proficiency: "edged" } };
  guard.items = [knife];
  twin.items = [];
  const [weapon] = turnTools.mobWeapons([fight.combatants.get("g1"), fight.combatants.get("g2")]);
  assert.equal(weapon.items.get("g1"), knife);
  assert.deepEqual(
    weapon.without.map(member => member.id),
    ["g2"]
  );
  // Only the members on the acting Count attack now; one on a later Count acts on its own turn.
  fight.turn = 1;
  assert.deepEqual(
    turnTools.mobAttackers(fight, turnTools.mobGroups(fight)[0]).map(member => member.id),
    ["g1", "g2"]
  );
  fight.combatants.get("g2").initiative = 10;
  assert.deepEqual(
    turnTools.mobAttackers(fight, { members: [fight.combatants.get("g1"), fight.combatants.get("g2")] }).map(m => m.id),
    ["g1"]
  );
  fight.combatants.get("g2").initiative = 15;
  // Allies on the mob's side are not offered as targets.
  for (const [id, disposition] of [
    ["h", 1],
    ["g1", -1],
    ["g2", -1],
    ["b", -1]
  ])
    fight.combatants.get(id).token = { id: `t-${id}`, disposition };
  assert.deepEqual(
    turnTools.mobFoes(fight, turnTools.mobGroups(fight)[0]).map(foe => foe.id),
    ["h"]
  );
  assert.equal(turnTools.mobAttackBlocked(fight, turnTools.mobGroups(fight)[0]), "");
  delete guard.items;
  delete twin.items;
  for (const id of ["h", "g1", "g2", "b"]) delete fight.combatants.get(id).token;
});

test("mob pairings measure each exact token before rolling, exclude distant members and respect the GC override", async () => {
  const { mobAttackPlan } = await import("../module/apps/gc/console-turn.mjs");
  const previous = globalThis.canvas;
  try {
    globalThis.canvas = { ready: true, scene: { grid: { distance: 5 } }, grid: { size: 100, distance: 5 } };
    const actor = { statuses: new Set(), system: {}, getActiveTokens: () => [] };
    const member = (id, x) => ({ id, actor, token: { id: `token-${id}`, x, y: 0, width: 1, height: 1, name: id } });
    const near = member("near", 0),
      far = member("far", 1000),
      target = member("target", 100);
    const knife = { system: { proficiency: "edged", qualities: "" } };
    const weapon = {
      items: new Map([
        [near.id, knife],
        [far.id, knife]
      ])
    };
    const plan = mobAttackPlan([near, far], [target], weapon);
    assert.equal(plan[0].blocked, "");
    assert.match(plan[1].blocked, /Beyond Reach/);
    assert.equal(plan.filter(pair => !pair.blocked).length, 1);
    assert.ok(plan[0].reach.distanceFeet < plan[1].reach.distanceFeet);
    assert.equal(
      mobAttackPlan([near, far], [target], weapon, { beyondReach: true }).filter(pair => !pair.blocked).length,
      2
    );
    near.token.x = 2000;
    assert.equal(mobAttackPlan([near, far], [target], weapon).filter(pair => !pair.blocked).length, 0);
    knife.system.proficiency = "handgun";
    assert.equal(mobAttackPlan([near, far], [target], weapon).filter(pair => !pair.blocked).length, 2);
    target.isDefeated = true;
    assert.equal(mobAttackPlan([near, far], [target], weapon).filter(pair => !pair.blocked).length, 0);
  } finally {
    globalThis.canvas = previous;
  }
});

test("a Count that changes off-turn leaves the turn with the character who was acting", async () => {
  const { keepActingTurn } = await import("../module/apps/gc/combat.mjs");
  const order = ["x", "b", "r"].map(id => ({ id }));
  const fight = {
    id: "keep",
    started: true,
    turn: 1,
    turns: order,
    get combatant() {
      return this.turns[this.turn];
    },
    updates: [],
    async update(change, options) {
      this.updates.push([change, options?.spycraft2KeepTurn]);
      Object.assign(this, change);
    }
  };
  // First sight: the acting character is learned, nothing is written.
  assert.equal(await keepActingTurn(fight), null);
  assert.deepEqual(fight.updates, []);
  // R's readied action goes off and R now sorts ahead of B: place 1 is R, but B is still acting.
  fight.turns = ["x", "r", "b"].map(id => ({ id }));
  await keepActingTurn(fight);
  assert.deepEqual(fight.updates, [[{ turn: 2 }, true]]);
  assert.equal(fight.combatant.id, "b");
  // The acting character steps down on purpose: the turn passes to whoever stands in its place.
  fight.turns = ["x", "r", "q", "b"].map(id => ({ id }));
  await keepActingTurn(fight, { handOver: true });
  assert.equal(fight.updates.length, 1);
  assert.equal(fight.combatant.id, "q");
  fight.turns = ["q", "x", "r", "b"].map(id => ({ id }));
  await keepActingTurn(fight);
  assert.deepEqual(fight.updates.at(-1), [{ turn: 0 }, true]);
  // A Delay names the place it left: the lead GM moves the turn there and starts that turn.
  fight.turns = ["x", "r", "b", "q"].map(id => ({ id }));
  fight.turn = 3;
  await keepActingTurn(fight, { handOver: true, handOverTurn: 0 });
  assert.deepEqual(fight.updates.at(-1), [{ turn: 0 }, true]);
  assert.equal(fight.combatant.id, "x");
});

test("console sections open for the state in play and keep the GC's choice until that state changes", () => {
  const planning = consoleSections({ missionActive: false, combat: false, conflictsRunning: false });
  assert.equal(planning.mission.open, true);
  assert.equal(planning.combat.open, false);
  assert.equal(planning.clock.open, false);
  const fighting = consoleSections({ missionActive: true, combat: true, conflictsRunning: true });
  assert.equal(fighting.mission.open, false);
  assert.equal(fighting.combat.open, true);
  assert.equal(fighting.conflicts.open, true);
  // Closing Combat during a fight sticks for that fight, but the next combat opens it again.
  const closed = { combat: { state: "running", open: false }, clock: { state: "always", open: true } };
  assert.equal(consoleSections({ missionActive: true, combat: true }, closed).combat.open, false);
  // Between fights Combat opens again, so Start a fight is in sight.
  assert.equal(consoleSections({ missionActive: true, combat: false }, closed).combat.open, true);
  assert.equal(
    consoleSections({ missionActive: true, combat: true }, { combat: { state: "idle", open: false } }).combat.open,
    true
  );
  assert.equal(consoleSections({ missionActive: true, combat: false }, closed).clock.open, true);
});

test("a new scene returns to standard; players cannot change GC state", async () => {
  await spend.setDramaticScene(true);
  assert.equal(state.isDramaticScene(), true);
  await game.settings.set("spycraft2", "usagePeriods", { scene: "scene-2" });
  assert.equal(state.isDramaticScene(), false);
  game.user.isGM = false;
  await assert.rejects(() => state.setMission({}), /Only the GC/);
  game.user.isGM = true;
});

test("GC console registers a GM-only sidebar tab and opens the shared sidebar instance", async () => {
  const previousUI = CONFIG.ui;
  CONFIG.ui = {
    sidebar: class {
      static TABS = { chat: {}, combat: {}, scenes: { gmOnly: true } };
    }
  };
  try {
    registerGCConsoleTab();
    registerGCConsoleTab();
    // The redesigned console is the tab (the switch-over, #491).
    const { MissionsConsole } = await import("../module/apps/gc/missions/console/shell.mjs");
    assert.equal(CONFIG.ui.gc, MissionsConsole);
    assert.equal(MissionsConsole.tabName, "gc");
    // Beside the tracker it works with; Chat keeps its place at the front.
    assert.deepEqual(Object.keys(CONFIG.ui.sidebar.TABS), ["chat", "combat", "gc", "scenes"]);
    assert.equal(CONFIG.ui.sidebar.TABS.gc.gmOnly, true);
    const calls = [];
    ui.gc = {
      async render(options) {
        calls.push(["render", options]);
      },
      activate() {
        calls.push(["activate"]);
      }
    };
    // With no pop-out to offer, the console opens in the sidebar.
    assert.equal(await openGCConsole(), ui.gc);
    assert.equal(game.spycraft2.gc.console, ui.gc);
    assert.deepEqual(calls, [["render", { force: true }], ["activate"]]);
    // By default it opens as a window, so the chat log stays in the sidebar.
    const popout = {
      bringToFront: () => calls.push(["front"]),
      element: { querySelector: () => ({ focus: () => calls.push(["focus"]) }) }
    };
    ui.gc.renderPopout = async () => (calls.push(["popout"]), popout);
    assert.equal(await openGCConsole(), popout);
    assert.deepEqual(calls.slice(2), [["popout"], ["front"], ["focus"]]);
    const reopenedAt = calls.length;
    popout.element.contains = () => true;
    await openGCConsole();
    assert.deepEqual(
      calls.slice(reopenedAt),
      [["popout"], ["front"]],
      "a control already focused in the Console keeps focus"
    );
    assert.equal(await openGCConsole({ window: false }), ui.gc);
    calls.splice(2);
    delete ui.gc.renderPopout;
    game.user.isGM = false;
    assert.equal(MissionsConsole.prototype._canRender({}), false);
    await openGCConsole();
    assert.equal(calls.length, 2, "player requests cannot open the console");
  } finally {
    CONFIG.ui = previousUI;
    game.user.isGM = true;
    delete ui.gc;
    game.spycraft2.gc.console = null;
  }
});

test("starting a dramatic scene previews who doubles, lets the GC take one off and says so in chat (B-029)", async () => {
  await state.setSceneState({ dramatic: false, source: null });
  const fight = makeCombat([
    ["d-guard", guard, 12, false],
    ["d-boss", boss, 30, false],
    ["d-a1", actors.get("a1"), 20, true]
  ]);
  assert.deepEqual(
    spend.dramaticDoublingPreview(fight).map(row => [row.id, row.from, row.to]),
    [
      ["d-guard", 12, 24],
      ["d-boss", 30, 50]
    ]
  );
  const result = await spend.startDramaticScene(fight, { source: "scripted", "double-d-boss": false });
  assert.equal(state.getSceneState().dramatic, true);
  assert.equal(fight.combatants.get("d-guard").initiative, 24);
  assert.equal(fight.combatants.get("d-boss").initiative, 30, "taken off the list by the GC");
  assert.equal(fight.combatants.get("d-a1").initiative, 20);
  assert.deepEqual(result.skipped, ["d-boss"]);
  assert.match(lastMessage(), /Dramatic scene, scripted/);
  assert.match(lastMessage(), /Left as they were: /);
  // A later pass leaves the one the GC took off alone.
  await spend.doubleOpponentInitiative(fight, { quiet: true });
  assert.equal(fight.combatants.get("d-boss").initiative, 30);
  await state.setSceneState({ dramatic: false, source: null });
});

test("a dramatic scene doubles hostile combatants only (p.424)", () => {
  assert.equal(spend.dramaticOpponent({ hasPlayerOwner: false, token: { disposition: -1 } }), true);
  assert.equal(spend.dramaticOpponent({ hasPlayerOwner: false, token: { disposition: 1 } }), false, "an ally");
  assert.equal(spend.dramaticOpponent({ hasPlayerOwner: false, token: { disposition: 0 } }), false, "neutral");
  assert.equal(spend.dramaticOpponent({ hasPlayerOwner: true, token: { disposition: -1 } }), false);
  assert.equal(spend.dramaticOpponent({ hasPlayerOwner: false }), true, "no token: any NPC");
});

test("an agent's Triumph since the mission began ticks the settlement's Triumph box (p.331)", async () => {
  const saved = state.getMission();
  await state.updateMission({ active: true, startedAt: 1000 });
  try {
    game.messages = [{ timestamp: 2000, speaker: { actor: "guard" }, flags: { spycraft2: { triumphed: true } } }];
    assert.equal(missionSettlementDefaults().triumph, false, "an NPC's Triumph does not count");
    game.messages.push({ timestamp: 500, speaker: { actor: "a1" }, flags: { spycraft2: { triumphed: true } } });
    assert.equal(missionSettlementDefaults().triumph, false, "one from before the mission does not count");
    game.messages.push({ timestamp: 2000, speaker: { actor: "a1" }, flags: { spycraft2: { triumphed: true } } });
    assert.equal(missionSettlementDefaults().triumph, true);
    // An agent who is not on the mission's team does not count.
    await state.updateMission({ team: ["a2"] });
    assert.equal(missionSettlementDefaults().triumph, false, "a1 is not on this team");
    await state.updateMission({ team: ["a1", "a2"] });
    assert.equal(missionSettlementDefaults().triumph, true);
    // One the GC's client recorded counts though this client cannot read its card (a whispered or blind roll).
    game.messages = Object.assign([], { get: () => undefined });
    assert.equal(missionSettlementDefaults().triumph, false);
    await state.updateMission({ triumphMessageId: "hidden" });
    assert.equal(missionSettlementDefaults().triumph, true, "logged on the mission");
    // A recorded card this client can read, whose Triumph was taken back, no longer counts.
    const undone = {
      id: "hidden",
      timestamp: 2000,
      speaker: { actor: "a1" },
      flags: { spycraft2: { triumphed: false } }
    };
    game.messages = Object.assign([undone], { get: id => (id === "hidden" ? undone : undefined) });
    assert.equal(missionSettlementDefaults().triumph, false);
  } finally {
    delete game.messages;
    await state.setMission(saved);
  }
});

test("a mission Caliber increase reaches the team's reserves, with an Undo, and reminds them of the swap (p.398)", async () => {
  const saved = state.getMission(),
    a1 = actors.get("a1"),
    a2 = actors.get("a2"),
    before = { a1: structuredClone(a1.system), a2: structuredClone(a2.system) };
  try {
    await state.setMission({ ...saved, active: true, ended: false, caliber: 1, team: ["a1", "a2"] });
    a1.system.usagePeriods = { mission: "m1" };
    a1.system.missionReserves = { epoch: "m1", caliber: 1, picks: { W: 1 }, spent: {}, common: 0 };
    a2.system.usagePeriods = { mission: "m1" };
    delete a2.system.missionReserves;
    const start = messages.length;
    assert.equal(await spend.recordCaliberIncrease(3), 2);
    assert.equal(state.getMission().caliber, 3);
    assert.equal(a1.system.missionReserves.caliber, 3);
    assert.equal(a2.system.missionReserves, undefined, "no reserves yet: nothing to raise");
    const posted = messages.slice(start);
    const undo = posted.find(m => m.flags?.spycraft2?.undo);
    assert.equal(undo?.flags.spycraft2.undo.entries.length, 1, "an Undo note for the one agent changed");
    assert.deepEqual(
      (({ was, now }) => ({ was, now }))(undo.flags.spycraft2.undo.missionCaliber),
      { was: 1, now: 3 },
      "the same note puts the mission's Caliber back"
    );
    assert.ok(posted.some(m => /Mission Caliber is now III/.test(m.content) && /p\.398/.test(m.content)));
  } finally {
    await state.setMission(saved);
    a1.system = before.a1;
    a2.system = before.a2;
  }
});

test("round-3 council: an NPC card's critical is priced like an agent's, a free one spends nothing, and the card text is rebuilt", async () => {
  const { gcActivateThreat } = await import("../module/apps/gc/npc-card-dice.mjs");
  const { ActorOutcomes } = await import("../module/documents/actor/outcomes.mjs");
  await import("../module/apps/actor-prompts/index.mjs");
  const methods = ActorOutcomes(class {}).prototype;
  boss.usagePeriods = { session: "initial", mission: "initial" };
  guard.usagePeriods = { session: "initial", mission: "initial" };
  boss.syncRollErrorEffect = guard.syncRollErrorEffect = async () => {};
  boss.activateCritical = methods.activateCritical;
  guard.activateCritical = methods.activateCritical;
  const card = check => ({
    id: `critical-${++idCounter}`,
    isOwner: true,
    isAuthor: true,
    flags: {
      spycraft2: {
        checkKind: "attack",
        actorUuid: boss.uuid,
        successConfirmed: true,
        naturalDie: 20,
        threatConfirmed: true,
        rawTotal: 20,
        effectiveTotal: 20,
        ...check
      }
    },
    async update(patch) {
      this.patch = patch;
      for (const [path, value] of Object.entries(patch))
        if (path === "flags.spycraft2") this.flags.spycraft2 = value;
        else if (path.startsWith("flags.spycraft2.")) this.flags.spycraft2[path.slice(16)] = value;
    }
  });
  const before = gcDiceStatus().value;
  // Laser damage takes the 1-die wounds critical to 0: recorded without a spend.
  const laser = card({ attackContext: { laser: true } });
  assert.equal((await gcActivateThreat(laser, boss, { preset: "hit.wounds" })).cost, 0);
  assert.equal(laser.flags.spycraft2.criticalActivation.cost, 0);
  assert.deepEqual(laser.flags.spycraft2.criticalActivation.sources, ["Laser damage –1"]);
  assert.equal(typeof laser.patch.flavor, "string", "the card's text is rebuilt");
  assert.equal(gcDiceStatus().value, before);
  // Tough Luck adds a die to what the GC pays.
  const marked = card({ blackCat: { toughLuck: true } });
  assert.equal((await gcActivateThreat(marked, boss, { preset: "hit.wounds" })).cost, 2);
  assert.equal(marked.flags.spycraft2.criticalActivation.cost, 2);
  assert.equal(gcDiceStatus().value, before - 2);
  // A standard NPC without treacherous gets no laser discount and no critical.
  const plain = card({ actorUuid: guard.uuid, attackContext: { laser: true } });
  assert.equal(await gcActivateThreat(plain, guard, { preset: "hit.wounds" }), false);
  assert.equal(plain.flags.spycraft2.criticalSuccess, undefined);
});

// Last: it begins a session, which later tests do not expect.
test("Previous turn passes over a defeated combatant", async () => {
  const { stepBackTurn } = await import("../module/apps/gc/combat.mjs");
  const calls = [];
  const fight = {
    started: true,
    round: 2,
    turn: 2,
    turns: [{ isDefeated: false }, { isDefeated: true }, { isDefeated: false }],
    update: async (change, options) => calls.push(["update", change, options]),
    previousTurn: async () => calls.push(["previous"])
  };
  await stepBackTurn(fight);
  assert.deepEqual(calls, [["update", { turn: 0 }, { direction: -1 }]]);
  fight.turn = 0;
  await stepBackTurn(fight);
  assert.deepEqual(calls.at(-1), ["previous"]);
});

test("an NPC dropped on an organization row is linked once and can be unlinked", async () => {
  const orgs = await import("../module/apps/gc/organizations.mjs");
  const id = await (async () => {
    const all = state.getOrganizations();
    const key = "orgLinkTest";
    await state.saveOrganization(key, { ...(Object.values(all)[0] ?? {}), name: "Directorate", npcs: [] });
    return key;
  })();
  const npc = { type: "npc", uuid: "Actor.linkme", name: "Handler" };
  assert.equal(await orgs.linkOrganizationNpc(id, npc), "Actor.linkme");
  assert.equal(await orgs.linkOrganizationNpc(id, npc), null);
  assert.deepEqual(state.getOrganizations()[id].npcs, [{ uuid: "Actor.linkme", name: "Handler" }]);
  assert.deepEqual(orgs.organizationRows().find(row => row.id === id).npcs, [
    { uuid: "Actor.linkme", name: "Handler" }
  ]);
  await orgs.unlinkOrganizationNpc(id, "Actor.linkme");
  assert.deepEqual(state.getOrganizations()[id].npcs, []);
  await state.saveOrganization(id, null);
});

test("campaign qualities say whether the system applies them, and effect keys read as words", async () => {
  const { qualityHandling, effectLabel } = await import("../module/apps/gc/console-view.mjs");
  assert.equal(qualityHandling({ effects: { gearCaliberShift: 1, wealthBonus: 4 } }), "auto");
  assert.equal(qualityHandling({ effects: { goodAndEvil: true } }), "hand");
  assert.equal(qualityHandling({ effects: { goodAndEvil: true, attackModifier: 1 } }), "partly");
  assert.equal(effectLabel("gearCaliberShift"), "gear Caliber shift");
});

test("the fluid event dialog finds an event's refusal before closing", async () => {
  const { fluidEventRefusal } = await import("../module/apps/gc/combat.mjs");
  const fight = { round: 1 };
  const unrolled = { name: "Guard", isOwner: true, initiative: null, parent: fight, flags: {} };
  assert.match(fluidEventRefusal(unrolled, "press", {}), /not rolled Initiative/);
  assert.match(fluidEventRefusal({ ...unrolled, isOwner: false }, "press", {}), /do not control/);
  const pressed = {
    ...unrolled,
    initiative: 30,
    flags: { spycraft2: { fluid: { round: 1, pressed: true, modifiers: [] } } }
  };
  assert.notEqual(fluidEventRefusal(pressed, "press", {}), "");
  assert.equal(fluidEventRefusal({ ...pressed, flags: {} }, "press", {}), "");
});

test("a pool set up for another Caliber, and untouched since, offers one button that brings it in step", async () => {
  const before = game.settings.get("spycraft2", "gcActionDice"),
    m = state.getMission();
  await state.updateMission({ caliber: 2 });
  await game.settings.set("spycraft2", "gcActionDice", {
    value: 4,
    session: String(game.settings.get("spycraft2", "usagePeriods")?.session ?? "initial"),
    playersPresent: 2,
    caliber: 1,
    lastReason: "Session start"
  });
  const stale = consoleContext().dice.stale;
  assert.match(stale.line, /Caliber I;.*Caliber II\./);
  assert.match(stale.button, /Reset to 6 dice/);
  await game.settings.set("spycraft2", "gcActionDice", { ...gcDiceStatus(), lastReason: "Helpful hint" });
  assert.equal(consoleContext().dice.stale, null, "once a die has moved, the GC adjusts by hand");
  await state.updateMission({ caliber: m.caliber });
  await game.settings.set("spycraft2", "gcActionDice", before);
});

test("the console's live line says who is still to roll Initiative, then whose turn it is, and the requests", () => {
  const turns = [
    { name: "Ana", initiative: null },
    { name: "Guard", initiative: undefined },
    { name: "Down", initiative: null, isDefeated: true },
    { name: "Ben", initiative: 14 }
  ];
  assert.equal(liveLine({ started: false, turns }), "Still to roll Initiative: Ana, Guard.");
  assert.equal(liveLine({ started: false, turns: [turns[3]] }), "Every combatant has an Initiative Count.");
  // An encounter with nobody in it yet says nothing about Initiative.
  assert.equal(liveLine({ started: false, turns: [] }), "");
  assert.equal(liveLine({ started: true, round: 1, combatant: { name: "Ana" }, turns }), "Round 1: Ana's turn.");
  assert.equal(liveLine(null), "");
  assert.equal(liveLine(null, 1), "1 player request waiting.");
  assert.equal(
    liveLine({ started: true, round: 2, combatant: { name: "Ben" }, turns }, 3),
    "Round 2: Ben's turn. 3 player requests waiting."
  );
});

test("a search that finds nothing names the view that holds the tool (B-244)", async () => {
  const { searchOtherViews } = await import("../module/apps/gc/console-view.mjs");
  const play = Object.entries(searchOtherViews("play"));
  assert.ok(play.some(([words, line]) => /caliber/.test(words) && /Prep/.test(line)));
  assert.ok(!play.some(([words]) => /initiative/.test(words)));
  assert.ok(Object.values(searchOtherViews("prep")).some(line => /Play/.test(line)));
  assert.ok(!Object.values(searchOtherViews("wrap")).some(line => /Wrap-up view\.$/.test(line) && /Ending/.test(line)));
});

test("a GC ruling is written on the roll card with its reason and can be taken off (B-037)", async () => {
  const { withGCRuling } = await import("../module/apps/gc/card-ruling.mjs");
  const { checkFlavor } = await import("../module/rules/outcomes.mjs");
  const check = { checkKind: "skill", rawTotal: 12, effectiveTotal: 12, naturalDie: 9 };
  const ruled = withGCRuling(check, { outcome: "success", note: "The guard was <asleep>" }, "GC");
  assert.deepEqual(ruled.gcRuling, { outcome: "success", note: "The guard was <asleep>", by: "GC" });
  assert.match(checkFlavor(ruled), /GC ruling: this roll counts as a success\. The guard was &lt;asleep&gt;/);
  assert.equal(withGCRuling(ruled, { outcome: "" }).gcRuling, undefined);
  assert.equal(withGCRuling(check, { outcome: "maybe" }), null);
  assert.doesNotMatch(checkFlavor(check), /GC ruling/);
});

test("a Terminal Situation can use an agent's ordinary die without spending GC dice or rolling", async () => {
  const { ActorActionDice } = await import("../module/documents/actor/action-dice.mjs");
  await import("../module/apps/actor-prompts/index.mjs");
  const payer = Object.assign(new (ActorActionDice(class {}))(), agent("terminalPayer", 5));
  payer.system.actionDice.die = 6;
  actors.set(payer.id, payer);
  const priorFromUuidSync = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid => [...actors.values()].find(actor => actor.uuid === uuid) ?? null;
  const before = gcDiceStatus().value;
  try {
    const line = spend.spendCostLine(
      { id: "terminalSituation", payerId: payer.uuid },
      { dramatic: false, status: { value: 0, current: false } }
    );
    assert.match(line, /pays 1 action die: 3 → 2/);
    const result = await spend.spendGCDice({ id: "terminalSituation", payerId: payer.uuid });
    assert.equal(result.cost, 1);
    assert.equal(result.die, null);
    assert.equal(payer.system.actionDice.value, 2);
    assert.equal(gcDiceStatus().value, before);
    const receipt = messages.findLast(message => message.flags?.spycraft2?.terminalSituation);
    assert.equal(receipt.flags.spycraft2.terminalSituation.payment.count, 1);
    assert.match(receipt.content, /No die rolled/);
    assert.deepEqual(receipt.whisper, ["gm"]);
    assert.ok(messages.findLast(message => message.flags?.spycraft2?.undo)?.content.includes("Terminal Situation"));
    assert.equal(
      await spend.spendGCDice({ id: "terminalSituation", payerId: payer.uuid, expectedTerminalCost: 99 }),
      false
    );
    assert.equal(payer.system.actionDice.value, 2);
    assert.match(warnings.at(-1), /cost changed/);
    payer.system.conditionContext = { shakenGrade: 4 };
    assert.equal(await spend.spendGCDice({ id: "terminalSituation", payerId: payer.uuid }), false);
    assert.equal(payer.system.actionDice.value, 2);
    assert.match(warnings.at(-1), /Shaken IV/);
    payer.system.conditionContext = {};
    const oldCombat = game.combat;
    game.combat = { started: true };
    try {
      assert.equal(await spend.spendGCDice({ id: "terminalSituation", payerId: payer.uuid }), false);
      assert.equal(payer.system.actionDice.value, 2);
      assert.match(warnings.at(-1), /outside combat/);
    } finally {
      game.combat = oldCombat;
    }
  } finally {
    actors.delete(payer.id);
    globalThis.fromUuidSync = priorFromUuidSync;
  }
});

test("the spend dialog states the cost and the pool before and after (B-042)", () => {
  const context = { dramatic: false, status: { value: 5, current: true } };
  const line = spend.spendCostLine({ id: "boostDC", dcCheck: "vault door" }, context);
  assert.match(line, /Costs 1 die: the pool goes from 5 to 4\./);
  assert.match(line, /Rolls a d12\./);
  // An incomplete entry shows no cost: the refusal beside the button says what is missing.
  assert.equal(spend.spendCostLine({ id: "boostDC", dcCheck: "" }, context), "");
  assert.equal(spend.spendCostLine({ id: "boostRoll", actorId: "" }, context), "");
});

test("the chat log's right-click menu offers the ruling to the GC on a roll card only", async () => {
  const { rulingMenuEntry } = await import("../module/apps/gc/card-ruling.mjs");
  const before = { messages: game.messages, isGM: game.user.isGM };
  try {
    game.messages = new Map([
      ["roll", { flags: { spycraft2: { rawTotal: 14 } } }],
      ["note", { flags: { spycraft2: {} } }]
    ]);
    game.user.isGM = true;
    const entry = rulingMenuEntry();
    assert.equal(entry.visible({ dataset: { messageId: "roll" } }), true);
    assert.equal(entry.visible({ dataset: { messageId: "note" } }), false);
    game.user.isGM = false;
    assert.equal(entry.visible({ dataset: { messageId: "roll" } }), false);
  } finally {
    game.messages = before.messages;
    game.user.isGM = before.isGM;
  }
});

test("the Damage save dialog shows the DC the new injury will be rolled against (B-068)", async () => {
  const { damageSavePreview } = await import("../module/apps/gc/npc-damage-save.mjs");
  assert.match(damageSavePreview(6, 9), /DC 17 \(10 \+ half of 15: 6 already taken this scene and 9 now\)/);
  assert.match(damageSavePreview(6, ""), /Enter the damage/);
  const { adjustedSavePreview, damageAfterAdjustments } = await import("../module/apps/gc/npc-damage-save.mjs");
  const tough = { system: { survivalStats: { resistances: { subdual: 8 }, resistanceSources: [] } } };
  assert.equal(damageAfterAdjustments(tough, { damage: 10, kind: "lethal" }), 10);
  assert.equal(damageAfterAdjustments(tough, { damage: 10, kind: "subdual" }), 2);
  assert.match(adjustedSavePreview(tough, 0, { damage: 10, kind: "subdual" }), /10 damage counts as 2 .* DC 11 /);
  assert.match(adjustedSavePreview(tough, 0, { damage: 8, kind: "subdual" }), /no save is rolled/);
  assert.match(adjustedSavePreview(tough, 0, { damage: 10, kind: "lethal" }), /^This save: DC 15 /);
});

test("an attack card's first line names its target (B-077)", async () => {
  const { checkFlavor, attackTargetName } = await import("../module/rules/outcomes.mjs");
  const attack = { checkKind: "attack", baseFlavor: "Pistol attack", rawTotal: 15, effectiveTotal: 15, naturalDie: 9 };
  assert.equal(attackTargetName(attack), "");
  const settled = { ...attack, attackResolution: { targetName: "Sentry <2>", hit: true, defense: 12, margin: 3 } };
  assert.match(checkFlavor(settled), /^Pistol attack · at Sentry &lt;2&gt;<br>/);
  assert.equal(attackTargetName({ ...settled, checkKind: "skill" }), "");
});

test("game terms are worded once and found by name (B-110)", async () => {
  const { glossary, termMeans } = await import("../module/apps/glossary.mjs");
  const terms = glossary();
  assert.ok(terms.length >= 15);
  assert.equal(new Set(terms.map(entry => entry.term)).size, terms.length);
  assert.ok(terms.every(entry => entry.means.length <= 200 && /\.$/.test(entry.means)));
  assert.match(termMeans("threat level"), /1 to 20/);
  assert.equal(termMeans("no such term"), null);
});

test("a console tool that needs only its own press can go to the hotbar and be run by name (B-124)", async () => {
  const { hotbarTool, runConsoleTool } = await import("../module/apps/gc/console-actions.mjs");
  assert.equal(hotbarTool({ dataset: { action: "spendDice", tooltip: "x" } }), true);
  assert.equal(hotbarTool({ dataset: { action: "cardNextStep", combatant: "c1" } }), false);
  // Only the console's kept tools: a view's own button (Prep's quick add, the old console's buttons) is not.
  assert.equal(hotbarTool({ dataset: { action: "quickObjective" } }), false);
  assert.equal(hotbarTool({ dataset: { action: "nextStoryScene" } }), false);
  assert.equal(hotbarTool({ dataset: { action: "spendDice" }, disabled: true }), false);
  const { onHotbarDrop } = await import("../module/apps/hotbar.mjs");
  const made = [];
  const before = { macros: game.macros, Macro: globalThis.Macro, assign: game.user.assignHotbarMacro };
  try {
    game.macros = [];
    globalThis.Macro = { create: async data => (made.push(data), data) };
    game.user.assignHotbarMacro = async () => true;
    assert.equal(onHotbarDrop(null, { type: "spycraft2.gcTool", action: "spendDice", name: "Spend dice" }, 3), false);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(made[0].command, 'game.spycraft2.gc.run("spendDice");');
    // A name that is not a plain action is not turned into code.
    assert.equal(onHotbarDrop(null, { type: "spycraft2.gcTool", action: 'x");alert(1);("' }, 3), true);
  } finally {
    game.macros = before.macros;
    globalThis.Macro = before.Macro;
    game.user.assignHotbarMacro = before.assign;
  }
  // A macro made for a tool the console no longer has says so; a kept tool runs through the console's runAction.
  const refusals = [];
  const keepWarn = ui.notifications.warn,
    keepGC = ui.gc;
  ui.notifications.warn = message => refusals.push(message);
  try {
    await runConsoleTool("beginSession");
    assert.match(refusals[0], /no tool called beginSession/);
    const ran = [];
    ui.gc = {
      runAction: async (handler, event, target, options) => ran.push([typeof handler, target.dataset.action, options])
    };
    await runConsoleTool("spendDice");
    // Run detached: the tool need not have a button in the view on screen.
    assert.deepEqual(ran, [["function", "spendDice", { detached: true }]]);
    // A kept tool a view wraps runs as the view registered it, like its button.
    const { consoleAction, registerConsoleActions } = await import("../module/apps/gc/missions/console/registry.mjs");
    if (!consoleAction("dramaticOn")) registerConsoleActions("hotbar-test", { dramaticOn: async () => "wrapped" });
    const wrapped = consoleAction("dramaticOn");
    let used = null;
    ui.gc = { runAction: async handler => (used = handler) };
    await runConsoleTool("dramaticOn");
    assert.equal(used, wrapped);
  } finally {
    ui.notifications.warn = keepWarn;
    ui.gc = keepGC;
  }
});

test("a Joint Action puts its members on the leader's Count for one round only (p.358)", async () => {
  const { jointCount, jointActionPlan } = await import("../module/apps/gc/combat.mjs");
  const member = { initiative: 8, flags: { spycraft2: { jointAction: { round: 3, count: 17, leader: "l" } } } };
  assert.equal(jointCount(member, 3), 17);
  assert.equal(jointCount(member, 4), 8, "back on their own Count afterwards");
  assert.equal(jointCount({ initiative: 12 }, 3), 12);
  const { turnAfterJointEnd } = await import("../module/apps/gc/combat.mjs");
  assert.deepEqual(
    turnAfterJointEnd({ order: ["lead", "member", "foe"], turn: 1 }, ["lead", "foe", "member"], ["lead", "member"]),
    { index: 1, handed: true },
    "the acting member's turn is used up, so the opponent still to act is next"
  );
  assert.deepEqual(
    turnAfterJointEnd({ order: ["lead", "member", "foe"], turn: 2 }, ["lead", "foe", "member"], ["lead", "member"]),
    { index: 1, handed: false },
    "an acting combatant outside the joint action keeps the turn"
  );
  assert.deepEqual(
    turnAfterJointEnd({ order: ["foe", "lead", "member"], turn: 2 }, ["foe", "lead", "member"], ["lead", "member"]),
    { index: 2, handed: false },
    "nobody left to act: the turn stays where it is"
  );
  assert.deepEqual(jointActionPlan(1, 2), { limit: 2, dc: 20, over: false, none: false });
  assert.equal(jointActionPlan(-2, 2).over, true, "a low Charisma still includes one");
  assert.equal(jointActionPlan(3, 0).none, true);
});

test("a Delay hands the turn on even when the fight first keeps the delayer active", async () => {
  const { keepActingTurn } = await import("../module/apps/gc/combat.mjs");
  // Guard (11) delays to 5 behind Latch and Mercenary (6): Latch, in the Guard's old place, acts next.
  const fight = {
    id: "delay-race",
    started: true,
    turn: 0,
    turns: ["guard", "latch", "merc", "anton"].map(id => ({ id })),
    get combatant() {
      return this.turns[this.turn];
    },
    flips: 1,
    async update(change) {
      Object.assign(this, change);
      // The core fight keeps its current combatant once, moving the turn back onto the delayer.
      if (this.flips-- > 0) setTimeout(() => (this.turn = this.turns.findIndex(e => e.id === "guard")), 10);
    }
  };
  await keepActingTurn(fight);
  fight.turns = ["latch", "merc", "guard", "anton"].map(id => ({ id }));
  fight.turn = 2;
  await keepActingTurn(fight, { handOver: true, handOverTurn: 0 });
  assert.equal(fight.combatant.id, "latch");
});

test("a Delay that passes nobody keeps the delayer's turn", async () => {
  const { keepActingTurn } = await import("../module/apps/gc/combat.mjs");
  const fight = {
    id: "delay-in-place",
    started: true,
    turn: 0,
    turns: ["guard", "latch"].map(id => ({ id })),
    get combatant() {
      return this.turns[this.turn];
    },
    async update(change) {
      Object.assign(this, change);
    }
  };
  await keepActingTurn(fight);
  await keepActingTurn(fight, { handOver: true, handOverTurn: 0 });
  assert.equal(fight.combatant.id, "guard");
});

test("a tie roll-off during a Delay's hand-over keeps the turn with the one taking over", async () => {
  const { keepActingTurn } = await import("../module/apps/gc/combat.mjs");
  const fight = {
    id: "delay-tiebreak",
    started: true,
    turn: 0,
    turns: ["guard", "latch", "merc", "anton"].map(id => ({ id })),
    get combatant() {
      return this.turns[this.turn];
    },
    async update(change) {
      await new Promise(resolve => setTimeout(resolve, 5));
      Object.assign(this, change);
    }
  };
  await keepActingTurn(fight);
  fight.turns = ["latch", "merc", "guard", "anton"].map(id => ({ id }));
  fight.turn = 2;
  // The delay's hand-over and a tie roll-off's ordinary keep-turn pass run at once.
  await Promise.all([keepActingTurn(fight, { handOver: true, handOverTurn: 0 }), keepActingTurn(fight)]);
  assert.equal(fight.combatant.id, "latch");
});

test("a Delay's hand-over skips defeated combatants when the fight does", async () => {
  const { keepActingTurn } = await import("../module/apps/gc/combat.mjs");
  const settings = game.settings;
  game.settings = {
    ...settings,
    get: (scope, key) =>
      scope === "core" && key === "combatTrackerConfig" ? { skipDefeated: true } : settings.get(scope, key)
  };
  try {
    const fight = {
      id: "delay-defeated",
      started: true,
      turn: 0,
      turns: [{ id: "guard" }, { id: "dead", isDefeated: true }, { id: "latch" }],
      get combatant() {
        return this.turns[this.turn];
      },
      async update(change) {
        Object.assign(this, change);
      }
    };
    await keepActingTurn(fight);
    fight.turns = [{ id: "dead", isDefeated: true }, { id: "latch" }, { id: "guard" }];
    fight.turn = 2;
    await keepActingTurn(fight, { handOver: true, handOverTurn: 0 });
    assert.equal(fight.combatant.id, "latch", "the standing combatant acts, not the defeated one");
    // Passing only a defeated combatant keeps the delayer's turn.
    const lone = {
      ...fight,
      id: "delay-defeated-only",
      turn: 0,
      turns: [{ id: "guard" }, { id: "dead", isDefeated: true }]
    };
    Object.defineProperty(lone, "combatant", {
      get() {
        return this.turns[this.turn];
      }
    });
    await keepActingTurn(lone);
    lone.turns = [{ id: "dead", isDefeated: true }, { id: "guard" }];
    lone.turn = 1;
    await keepActingTurn(lone, { handOver: true, handOverTurn: 0 });
    assert.equal(lone.combatant.id, "guard");
  } finally {
    game.settings = settings;
  }
});

test("the Combat section shows a Joint Action member on the shared Count", async () => {
  const turnTools = await import("../module/apps/gc/console-turn.mjs");
  const fight = makeCombat([
    ["h", actors.get("a1"), 17, true],
    ["g1", guard, 12, false]
  ]);
  fight.combatants.get("g1").flags = { spycraft2: { jointAction: { round: 1, count: 17, leader: "h" } } };
  const row = turnTools.combatRows(fight).find(entry => entry.id === "g1");
  assert.equal(row.countValue, "17");
  assert.match(row.count, /Count 17 \(joint action; own 12\)/);
  assert.match(turnTools.actingBlock(fight).next, /count 17/);
});

test("after a reload, End turn reads this combatant's cards back to another combatant's attack", async () => {
  const { pendingDamageTarget } = await import("../module/apps/gc/console-turn.mjs");
  const previous = game.messages,
    keepTargets = game.user.targets;
  const other = { id: "o", tokenId: "t2", actor: { id: "boss" } };
  const combatant = { id: "c", tokenId: "t1", actor: { id: "guard" } };
  combatant.combat = { id: "fight-reload", combatants: [combatant, other] };
  const by = (token, flags) => ({ speaker: { token }, flags: { spycraft2: flags } });
  game.user.targets = new Set([
    { actor: { uuid: "Actor.ta", name: "A", type: "npc", isOwner: true } },
    { actor: { uuid: "Actor.tb", name: "B", type: "npc", isOwner: true } }
  ]);
  try {
    // This turn: damage, then a skill roll. The damage still counts.
    game.messages = [
      by("t2", { checkKind: "attack" }),
      by("t1", { checkKind: "damage" }),
      by("t1", { checkKind: "skill" })
    ];
    assert.equal(pendingDamageTarget(combatant), "2 targets");
    // Damage from an earlier turn, before the other combatant attacked, is not this turn's.
    game.messages = [
      by("t1", { checkKind: "damage" }),
      by("t2", { checkKind: "attack" }),
      by("t1", { checkKind: "skill" })
    ];
    assert.equal(pendingDamageTarget(combatant), "");
  } finally {
    game.messages = previous;
    game.user.targets = keepTargets;
  }
});

test("turn advance admits one in-flight call and releases the guard after rejection", async () => {
  let release,
    calls = 0;
  const Guarded = combat.fluidCombatClass(
    class {
      async nextTurn() {
        calls++;
        await new Promise((resolve, reject) => {
          release = calls === 1 ? reject : resolve;
        });
        return this;
      }
    }
  );
  const fight = new Guarded();
  const first = fight.nextTurn({ spycraft2Checked: true });
  await fight.nextTurn({ spycraft2Checked: true });
  assert.equal(calls, 1);
  release(new Error("advance failed"));
  await assert.rejects(first, /advance failed/);
  const next = fight.nextTurn({ spycraft2Checked: true });
  assert.equal(calls, 2);
  release();
  assert.equal(await next, fight);
});

test("a new unresolved attack or a changed step needs a fresh skip warning", async () => {
  const { nextTurnAllowed } = await import("../module/apps/gc/console-turn.mjs");
  const fight = makeCombat([["warning-owner", guard, 15, false]]),
    before = game.messages;
  fight.id = "changed-waiting-step";
  fight.combatant.flags.spycraft2 = { actions: { round: 1, used: 1 } };
  const card = id => ({ id, speaker: { actor: guard.id }, flags: { spycraft2: { checkKind: "attack" } } });
  game.messages = [card("a")];
  try {
    assert.equal(nextTurnAllowed(fight), false);
    game.messages.push(card("b"));
    assert.equal(nextTurnAllowed(fight), false, "card B cannot inherit card A's warning");
    assert.equal(nextTurnAllowed(fight), true);
    assert.equal(nextTurnAllowed(fight), false);
    game.messages.at(-1).flags.spycraft2.successConfirmed = false;
    assert.equal(nextTurnAllowed(fight), false, "a changed card needs a fresh answer");
    assert.equal(nextTurnAllowed(fight), true);
  } finally {
    game.messages = before;
  }
});

test("incapacitated combatants cannot Ready, Delay or trigger a readied action", async () => {
  const { actorUnableToAct, actorOutOfFight } = await import("../module/rules/condition-context.mjs");
  const turn = await import("../module/apps/gc/console-turn.mjs");
  const actor = makeActor("unable", "npc", { defense: { total: 10 } });
  const fight = makeCombat([["unable-entry", actor, 20, false]]),
    entry = fight.combatant;
  for (const status of ["dazed", "stunned", "stun", "unconscious", "sleeping", "dead"]) {
    actor.statuses = new Set([status]);
    entry.flags.spycraft2 = { actions: { round: 1, used: 0 }, readied: { round: 1, trigger: "door opens" } };
    assert.equal(actorUnableToAct(actor), true, status);
    if (["dazed", "stunned", "stun"].includes(status)) assert.equal(actorOutOfFight(actor), false);
    assert.ok(combat.delayUnavailable(entry));
    assert.equal(await combat.delayCombatant(entry, 1), false);
    assert.equal(await combat.readyCombatant(entry), false);
    assert.equal(await combat.triggerReadied(entry), false);
    assert.ok(entry.flags.spycraft2.readied, "refusal preserves the held action");
    assert.equal(turn.actingBlock(fight).defeated, true);
    assert.deepEqual(turn.actingBlock(fight).weapons, []);
    assert.equal(turn.nextTurnAllowed(fight, { ownTurn: true }), true, "no idle warning for someone unable to act");
  }
  actor.statuses.clear();
  actor.system.conditionContext = { stunned: true };
  assert.equal(actorUnableToAct(actor), true);
});

test("Delay explains a spent action without implying the remaining half action is gone", async () => {
  const { actingBlock } = await import("../module/apps/gc/console-turn.mjs");
  const actor = makeActor("half-left", "npc", { defense: { total: 10 } });
  const fight = makeCombat([["half-left-entry", actor, 20, false]]),
    entry = fight.combatant;
  entry.flags.spycraft2 = { actions: { round: 1, used: 1 } };
  assert.match(combat.delayUnavailable(entry), /1 half action is still left/);
  assert.equal(actingBlock(fight).halfActions, "1 half action left");
  entry.flags.spycraft2.actions.used = 2;
  assert.match(combat.delayUnavailable(entry), /no actions left/);
  entry.flags.spycraft2.actions.used = 0;
  entry.initiative = 4;
  assert.match(combat.delayUnavailable(entry), /At Count 4.*minimum Count is 5/);
});

test("attack entry points refuse an incapacitated actor before opening a dialog", async () => {
  const { ActorAttackRolls } = await import("../module/documents/actor/attack-rolls.mjs");
  await import("../module/apps/actor-prompts/index.mjs");
  const actor = new (ActorAttackRolls(class {}))();
  Object.assign(actor, { name: "Guard", isOwner: true, statuses: new Set(["dazed"]) });
  assert.equal(await actor.rollAttack(null), false);
  assert.equal(await actor.rollRangedAttack(null), false);
});

test("a Delay Undo is refused after the handed-on turn acts or moves", async () => {
  const { delayUndoReason } = await import("../module/apps/undo.mjs");
  const previous = game.combats,
    fight = makeCombat([
      ["next", guard, 15, false],
      ["delayed", boss, 10, false]
    ]);
  fight.combatant.flags.spycraft2 = { actions: { round: 1, used: 0 } };
  game.combats = new Map([[fight.id, fight]]);
  const record = {
    combatTurn: {
      combat: fight.id,
      combatant: "delayed",
      round: 1,
      after: { round: 1, combatant: "next", actions: { round: 1, used: 0 } }
    }
  };
  try {
    assert.equal(delayUndoReason(record), "");
    fight.combatant.flags.spycraft2.actions.used = 1;
    assert.match(delayUndoReason(record), /fight has moved on/);
    fight.turn = 1;
    assert.ok(delayUndoReason(record));
    fight.turn = 0;
    fight.combatant.flags.spycraft2.actions.used = 0;
    fight.round = 2;
    assert.ok(delayUndoReason(record));
    assert.ok(delayUndoReason({ combatTurn: { combat: fight.id } }), "older Undo needs GC review");
  } finally {
    game.combats = previous;
  }
});

test("Reeling is visible and its lost actions preserve pre-action flat-footedness", async () => {
  const { actorConditionContext } = await import("../module/rules/condition-context.mjs");
  const { conditionContextFromStatuses } = await import("../module/rules/npc-conditions.mjs");
  const { conditionStamps } = await import("../module/sheets/agent-ux.mjs");
  const actor = makeActor("reeling-guard", "npc", npcSystem(), { statuses: new Set(["reeling", "flat-footed"]) });
  const fight = makeCombat([["reeling-row", actor, 15, false]]),
    entry = fight.combatant;
  assert.equal(actorConditionContext(actor).reeling, true);
  assert.equal(conditionContextFromStatuses(actor.statuses).reeling, true);
  assert.ok(combat.trackerRowStates(actor).includes("reeling"));
  assert.equal(
    conditionStamps({ conditionContext: actorConditionContext(actor) }).find(stamp => stamp.label === "Reeling")
      .condition,
    "reeling"
  );
  actor.effects = [
    {
      id: "reel",
      statuses: new Set(["reeling"]),
      changes: [],
      toObject: () => ({ _id: "reel", statuses: ["reeling"], changes: [] }),
      async delete() {
        actor.effects = [];
        actor.statuses.delete("reeling");
      }
    }
  ];
  actor.deleteEmbeddedDocuments = async (_kind, ids) => {
    for (const id of ids) await actor.effects.find(effect => effect.id === id)?.delete();
  };
  await combat.turnStart(fight, entry);
  assert.equal(entry.flags.spycraft2.actions.used, 2);
  assert.equal(actor.statuses.has("reeling"), false);
  assert.equal(actor.statuses.has("flat-footed"), true);
});

test("mob advancement survives reload and is consumed only after the turn moves", async () => {
  const { rememberGroupPass, passWaitingGroup } = await import("../module/apps/gc/console-turn.mjs");
  const fight = makeCombat([
    ["mob-a", guard, 20, false],
    ["mob-b", boss, 15, false],
    ["other", actors.get("a1"), 10, true]
  ]);
  fight.flags = {};
  await rememberGroupPass(fight, [fight.combatants.get("mob-a"), fight.combatants.get("mob-b")]);
  assert.deepEqual(fight.flags.spycraft2.groupPass.ids, ["mob-a", "mob-b"]);
  const reloaded = makeCombat([
    ["mob-a", guard, 20, false],
    ["mob-b", boss, 15, false],
    ["other", actors.get("a1"), 10, true]
  ]);
  reloaded.flags = structuredClone(fight.flags);
  reloaded.nextTurn = async () => {
    reloaded.turn++;
  };
  const previous = game.messages;
  game.messages = [];
  try {
    assert.equal(await passWaitingGroup(reloaded), true);
    assert.equal(reloaded.combatant.id, "mob-b");
    assert.deepEqual(reloaded.flags.spycraft2.groupPass.ids, ["mob-b"]);
    reloaded.nextTurn = async () => {};
    assert.equal(await passWaitingGroup(reloaded), false);
    assert.deepEqual(reloaded.flags.spycraft2.groupPass.ids, ["mob-b"], "a refused advance retains its member");
    reloaded.nextTurn = async () => {
      reloaded.turn++;
    };
    assert.equal(await passWaitingGroup(reloaded), true);
    assert.equal(reloaded.combatant.id, "other");
    assert.equal(reloaded.flags.spycraft2.groupPass, null);
  } finally {
    game.messages = previous;
  }
});

test("a mob member that attacks loses flat-footed immediately while reeling preserves it", async () => {
  const { finishMobAction } = await import("../module/apps/gc/console-turn.mjs");
  const first = makeActor("mob-first-action", "npc", npcSystem(), { statuses: new Set(["flat-footed"]) });
  const second = makeActor("mob-second-action", "npc", npcSystem(), { statuses: new Set(["flat-footed"]) });
  const fight = makeCombat([
    ["mob-acted-first", first, 20, false],
    ["mob-acted-second", second, 20, false]
  ]);
  first.participatingCombat = second.participatingCombat = fight;
  second.effects = [
    {
      id: "flat-mob",
      statuses: new Set(["flat-footed"]),
      changes: [],
      toObject: () => ({ _id: "flat-mob", statuses: ["flat-footed"], changes: [] })
    }
  ];
  second.deleteEmbeddedDocuments = async () => {
    second.effects = [];
    second.statuses.delete("flat-footed");
  };
  const message = { flags: { spycraft2: { checkKind: "attack", attackContext: { trained: true } } } };
  await finishMobAction(fight.combatants.get("mob-acted-second"), message);
  assert.equal(second.statuses.has("flat-footed"), false);
  assert.equal(first.statuses.has("flat-footed"), true, "a member that has not attacked keeps its state");
  second.statuses.add("flat-footed");
  second.statuses.add("reeling");
  await finishMobAction(fight.combatants.get("mob-acted-second"), message);
  assert.equal(second.statuses.has("flat-footed"), true);
});

test("current-round cover requests stay pending after reload even before an action pip is saved", async () => {
  const { pendingAttackOf, actingBlock } = await import("../module/apps/gc/console-turn.mjs");
  const actor = makeActor("queued-cover-actor", "npc", npcSystem());
  const fight = makeCombat([["queued-cover-entry", actor, 20, false]]),
    entry = fight.combatant;
  const before = game.messages;
  const message = {
    speaker: { actor: actor.id },
    flags: {
      spycraft2: {
        checkKind: "attack",
        actorUuid: actor.uuid,
        rawTotal: 14,
        effectiveTotal: 14,
        rollCombat: { id: fight.id, round: fight.round },
        coverRequest: { state: "queued" }
      }
    }
  };
  game.messages = [message];
  try {
    assert.equal(pendingAttackOf(entry), "cover");
    assert.match(actingBlock(fight).pendingStep, /Waiting for GC.*cover/);
    message.flags.spycraft2.rollCombat.round--;
    assert.equal(pendingAttackOf(entry), false, "an earlier round's request is not this turn's step");
    message.flags.spycraft2.rollCombat = { id: "another-fight", round: fight.round };
    assert.equal(pendingAttackOf(entry), false);
  } finally {
    game.messages = before;
  }
});

test("the Console names pending damage as before defenses rather than claiming the target loses that amount", async () => {
  const { actingBlock } = await import("../module/apps/gc/console-turn.mjs");
  const actor = makeActor("damage-basis", "npc", npcSystem());
  const fight = makeCombat([["damage-basis-entry", actor, 20, false]]);
  const previous = { messages: game.messages, targets: game.user.targets };
  try {
    game.user.targets = new Set([
      { actor: { uuid: "Actor.basis-target", name: "Protected target", type: "agent", isOwner: true } }
    ]);
    game.messages = [
      {
        speaker: { actor: actor.id },
        flags: {
          spycraft2: {
            checkKind: "damage",
            rawTotal: 12,
            effectiveTotal: 12,
            rollCombat: { id: fight.id, round: fight.round }
          }
        }
      }
    ];
    assert.equal(actingBlock(fight).applyLabel, "Apply to Protected target (12 before defenses)");
  } finally {
    game.messages = previous.messages;
    game.user.targets = previous.targets;
  }
});

test("Next turn asks before skipping an untouched NPC or an owed turn", async () => {
  const { nextTurnAllowed } = await import("../module/apps/gc/console-turn.mjs");
  const actor = makeActor("idle-npc", "npc", npcSystem()),
    fight = makeCombat([["idle-npc", actor, 20, false]]);
  const previous = game.messages;
  game.messages = [];
  fight.id = "npc-skip-warning";
  try {
    assert.equal(nextTurnAllowed(fight), false);
    assert.equal(nextTurnAllowed(fight), true);
    fight.flags = { spycraft2: { late: { round: 1, current: "idle-npc", ids: [] } } };
    assert.equal(nextTurnAllowed(fight), false);
    assert.equal(nextTurnAllowed(fight), true);
    fight.combatant.flags.spycraft2 = { actions: { round: 1, used: 1 } };
    assert.equal(nextTurnAllowed(fight), true, "a spent half action is sufficient to avoid the idle warning");
  } finally {
    game.messages = previous;
  }
});

test("Photo Finish in a chained chase reduces Acceleration and Turning across every running pair", async () => {
  const { conflictRatings } = await import("../module/rules/gc/conflict.mjs");
  answer(
    { type: "chase", name: "B chases A", predator: "B", prey: "A" },
    { lead: 5, p0: 6, q0: 5, p1: 4, q1: 4 },
    { type: "chase", name: "C chases B", predator: "C", prey: "B" },
    { lead: 5, p0: 7, q0: 6, p1: 5, q1: 4 }
  );
  const front = await conflicts.startConflictDialog(),
    rear = await conflicts.startConflictDialog();
  await state.saveConflict(front, {
    ...state.getConflicts()[front],
    chain: { group: "pf-chain", order: 0 },
    predator: { ...state.getConflicts()[front].predator, feats: ["Photo Finish"] }
  });
  await state.saveConflict(rear, {
    ...state.getConflicts()[rear],
    chain: { group: "pf-chain", order: 1 }
  });
  answer({ action: "photoFinish-predator", lead: 5 });
  await conflicts.manageConflict(front);
  const f = state.getConflicts()[front],
    r = state.getConflicts()[rear];
  assert.equal(f.photoFinish, 1);
  assert.equal(r.photoFinish, 1);
  assert.equal(conflictRatings(f, "predator").Acceleration, 4);
  assert.equal(conflictRatings(r, "prey").Acceleration, 4);
  assert.equal(conflictRatings(r, "predator").Acceleration, 5);
  assert.equal(conflictRatings(r, "predator").Turning, 3);
  answer({ action: "remove", lead: 5 }, { action: "remove", lead: 5 });
  await conflicts.manageConflict(front);
  await conflicts.manageConflict(rear);
});

test("two pairs chained behind the same chase at once take different positions", async () => {
  answer(
    { type: "chase", name: "Front", predator: "Agents", prey: "Courier" },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const front = await conflicts.startConflictDialog();
  answer(
    // Both setup dialogs are open together: each answers its first page, then each its second.
    { type: "chase", name: "Rear one", predator: "Police", prey: "Agents", chainBehind: front },
    { type: "chase", name: "Rear two", predator: "Press", prey: "Agents", chainBehind: front },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 },
    { lead: 5, p0: 6, q0: 4, p1: 3, q1: 6 }
  );
  const ids = await Promise.all([conflicts.startConflictDialog(), conflicts.startConflictDialog()]);
  const orders = ids.map(id => state.getConflicts()[id].chain.order).sort();
  assert.deepEqual(orders, [1, 2]);
  for (const id of [front, ...ids]) {
    answer({ action: "remove", lead: 0 });
    await conflicts.manageConflict(id);
  }
});

test("a pair chained in after Photo Finish starts with the chase's reduction", async () => {
  answer({ type: "chase", name: "B chases A", predator: "B", prey: "A" }, { lead: 5, p0: 6, q0: 5, p1: 4, q1: 4 });
  const front = await conflicts.startConflictDialog();
  await state.saveConflict(front, {
    ...state.getConflicts()[front],
    predator: { ...state.getConflicts()[front].predator, feats: ["Photo Finish"] }
  });
  answer({ action: "photoFinish-predator", lead: 5 });
  await conflicts.manageConflict(front);
  answer(
    { type: "chase", name: "C chases B", predator: "C", prey: "B", chainBehind: front },
    { lead: 5, p0: 7, q0: 6, p1: 5, q1: 4 }
  );
  const rear = await conflicts.startConflictDialog();
  assert.equal(state.getConflicts()[rear].photoFinish, 1);
  answer({ action: "remove", lead: 5 }, { action: "remove", lead: 5 });
  await conflicts.manageConflict(front);
  await conflicts.manageConflict(rear);
});

test("a once-per-chase Driving feat is used once per participant across chained pairs", async () => {
  answer(
    { type: "chase", name: "B chases A", predator: "B", prey: "A" },
    { lead: 5, p0: 6, q0: 5, p1: 4, q1: 4 },
    { type: "chase", name: "C chases B", predator: "C", prey: "B" },
    { lead: 5, p0: 7, q0: 6, p1: 5, q1: 4 }
  );
  const front = await conflicts.startConflictDialog(),
    rear = await conflicts.startConflictDialog();
  await state.saveConflict(front, {
    ...state.getConflicts()[front],
    chain: { group: "feat-chain", order: 0 },
    predator: { ...state.getConflicts()[front].predator, feats: ["Defensive Driving"] }
  });
  await state.saveConflict(rear, {
    ...state.getConflicts()[rear],
    chain: { group: "feat-chain", order: 1 },
    prey: { ...state.getConflicts()[rear].prey, feats: ["Defensive Driving"] }
  });
  answer({ action: "feat-predator-Defensive Driving", lead: 5 });
  await conflicts.manageConflict(front);
  assert.deepEqual(state.getConflicts()[front].featUses.predator, ["Defensive Driving"]);
  answer({ action: "feat-prey-Defensive Driving", lead: 5 });
  await conflicts.manageConflict(rear);
  assert.equal(state.getConflicts()[rear].featUses, undefined, "B cannot use it again as the rear pair's prey");
  answer({ action: "remove", lead: 5 }, { action: "remove", lead: 5 });
  await conflicts.manageConflict(front);
  await conflicts.manageConflict(rear);
});

test("a Manage crash can be undone by the GC, reopening the pair and any chained pairs it ended", async () => {
  answer(
    { type: "chase", name: "Front pair", predator: "B", prey: "A" },
    { lead: 4, p0: 6, q0: 5, p1: 4, q1: 4 },
    { type: "chase", name: "Rear pair", predator: "C", prey: "B" },
    { lead: 6, p0: 7, q0: 6, p1: 5, q1: 4 }
  );
  const front = await conflicts.startConflictDialog(),
    rear = await conflicts.startConflictDialog();
  await state.saveConflict(front, {
    ...state.getConflicts()[front],
    chain: { group: "undo-chain", order: 0 }
  });
  await state.saveConflict(rear, {
    ...state.getConflicts()[rear],
    chain: { group: "undo-chain", order: 1 }
  });
  const frontBefore = structuredClone(state.getConflicts()[front]),
    rearBefore = structuredClone(state.getConflicts()[rear]);
  dice(2);
  answer({ action: "crash-predator", lead: 4 });
  await conflicts.manageConflict(front);
  assert.equal(state.getConflicts()[front].winner, "prey");
  assert.equal(state.getConflicts()[rear].winner, "predator");
  assert.ok(state.getConflicts()[front].crashUndo);
  assert.ok(state.getConflicts()[rear].crashUndo);
  // Undo from the rear pair restores both pairs to their exact pre-crash state.
  answer({ action: "undoCrash", lead: 6 });
  await conflicts.manageConflict(rear);
  assert.deepEqual(state.getConflicts()[front], frontBefore);
  assert.deepEqual(state.getConflicts()[rear], rearBefore);
  // Undo from the front pair works the same way.
  dice(3);
  answer({ action: "crash-predator", lead: 4 });
  await conflicts.manageConflict(front);
  assert.equal(state.getConflicts()[front].winner, "prey");
  assert.equal(state.getConflicts()[rear].winner, "predator");
  answer({ action: "undoCrash", lead: 4 });
  await conflicts.manageConflict(front);
  assert.deepEqual(state.getConflicts()[front], frontBefore);
  assert.deepEqual(state.getConflicts()[rear], rearBefore);
  // A correction made to another pair after the crash refuses the Undo instead of being lost.
  dice(4);
  answer({ action: "crash-predator", lead: 4 });
  await conflicts.manageConflict(front);
  const crashedRear = state.getConflicts()[rear];
  await state.saveConflict(rear, { ...crashedRear, room: "tight" });
  answer({ action: "undoCrash", lead: 4 });
  await conflicts.manageConflict(front);
  assert.equal(state.getConflicts()[front].winner, "prey", "the Undo is refused");
  assert.equal(state.getConflicts()[rear].room, "tight", "the later correction is kept");
  answer({ action: "remove", lead: 4 }, { action: "remove", lead: 6 });
  await conflicts.manageConflict(front);
  await conflicts.manageConflict(rear);
});

test("End combat finds this fight's damage cards that nobody applied", async () => {
  const { waitingDamageInFight } = await import("../module/apps/gc/console-turn.mjs");
  const previous = { messages: game.messages, fromUuidSync: globalThis.fromUuidSync };
  const target = { uuid: "Actor.guard", name: "Guard" };
  globalThis.fromUuidSync = uuid => (uuid === target.uuid ? target : null);
  const card = flags => ({ speaker: { token: "t1" }, flags: { spycraft2: { checkKind: "damage", ...flags } } });
  try {
    game.messages = [
      card({ rollCombat: { id: "f1", round: 1 }, effectiveTotal: 7, sourceAttack: { targetUuid: target.uuid } }),
      card({
        rollCombat: { id: "f1", round: 2 },
        effectiveTotal: 5,
        sourceAttack: { targetUuid: target.uuid },
        damageAppliedBy: { x: { targetUuid: target.uuid } }
      }),
      card({ rollCombat: { id: "other", round: 1 }, effectiveTotal: 9, sourceAttack: { targetUuid: target.uuid } }),
      card({ effectiveTotal: 3, sourceAttack: { targetUuid: target.uuid } })
    ];
    const waiting = waitingDamageInFight({ id: "f1" });
    assert.deepEqual(
      waiting.map(entry => [entry.amount, entry.target]),
      [[7, "Guard"]]
    );
    assert.deepEqual(waitingDamageInFight(null), []);
  } finally {
    game.messages = previous.messages;
    globalThis.fromUuidSync = previous.fromUuidSync;
  }
});

test("the Console names an attack waiting on the target player's Defense as the card does", async () => {
  const { pendingAttackOf } = await import("../module/apps/gc/console-turn.mjs");
  const previous = game.messages;
  const combatant = { tokenId: "t1", actor: { id: "guard" }, combat: { id: "f1", round: 1 } };
  const card = flags => ({
    speaker: { token: "t1" },
    flags: { spycraft2: { checkKind: "attack", rollCombat: { id: "f1", round: 1 }, ...flags } }
  });
  try {
    game.messages = [card({ defenseResponsePending: { state: "waiting" } })];
    assert.equal(pendingAttackOf(combatant), "defense");
    game.messages = [card({ defenseResponsePending: { state: "answered" } })];
    assert.equal(pendingAttackOf(combatant), "resolve");
  } finally {
    game.messages = previous;
  }
});

test("an antagonist row recorded from a placed copy follows its new name, with the type after it (XG6-02)", async () => {
  const { antagonistLabel } = await import("../module/apps/gc/console.mjs");
  const row = { name: "Commando", actorName: "Commando" };
  assert.equal(antagonistLabel(row, { name: "Captain Orlov" }), "Captain Orlov (Commando)");
  assert.equal(antagonistLabel(row, { name: "Commando" }), "Commando");
  assert.equal(antagonistLabel(row, null), "Commando");
  assert.equal(antagonistLabel({ name: "", actorName: "Commando" }, { name: "Orlov" }), "Orlov");
  // A name the GC typed for the row is not a rename of the actor.
  const typed = { name: "Captain Orlov", actorName: "Commando" };
  assert.equal(antagonistLabel(typed, { name: "Commando" }), "Captain Orlov");
  assert.equal(antagonistLabel(typed, { name: "Major Orlov" }), "Major Orlov (Captain Orlov)");
  // A placed copy goes by its token's name.
  assert.equal(antagonistLabel(row, { name: "Commando", token: { name: "Orlov" } }), "Orlov (Commando)");
  // A row recorded before the actor's name was kept shows its own name.
  assert.equal(antagonistLabel({ name: "Captain Orlov" }, { name: "Commando" }), "Captain Orlov");
});

test("the Undo of a GC spend leaves what someone else changed on the NPC during it (#741)", async () => {
  const { applyUndo, installUndo } = await import("../module/apps/undo.mjs");
  await initializeGCDice({ playersPresent: 4, caliber: 3, replaceExisting: true });
  const kept = { vitality: boss.system.vitality, notes: boss.system.notes };
  boss.system.vitality = { value: 5, max: 30 };
  const outside = outsideDuring(installUndo, boss, "system.vitality", {
    "system.vitality.value": 8,
    "system.notes": "theirs"
  });
  try {
    diceQueue.length = 0;
    dice(6);
    await spend.spendGCDice({ id: "healNpc", actor: boss });
    assert.equal(outside.arrived, true);
    await applyUndo(messages.findLast(message => message.flags?.spycraft2?.undo));
    assert.equal(boss.system.vitality.value, 2, "the 6 healed are taken back and the other 3 lost stay lost");
    assert.equal(boss.system.notes, "theirs");
  } finally {
    outside.stop();
    Object.assign(boss.system, kept);
  }
});
