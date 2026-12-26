import test from "node:test";
import assert from "node:assert/strict";
import { CONTAGIONS } from "../module/rules/tables.mjs";
import { hazardState, exposurePlan } from "../module/rules/hazards.mjs";
import { transmissionPlan, transmissionRecords } from "../module/rules/contagion-transmission.mjs";
import {
  transmitContagion,
  resumeContagionTransmission,
  discardContagionTransmission
} from "../module/apps/contagion-transmission.mjs";
import { hazardsView } from "../module/apps/hazards.mjs";
import { applyUndo } from "../module/apps/undo.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const cold = CONTAGIONS.find(row => row.name === "Cold");
let serial = 0;
function patch(object, changes) {
  for (const [path, value] of Object.entries(changes)) {
    const parts = path.split(".");
    let at = object;
    for (const key of parts.slice(0, -1)) at = at[key] ??= {};
    const last = parts.at(-1);
    if (last.startsWith("-=")) delete at[last.slice(2)];
    else at[last.replace(/^==/, "")] = structuredClone(value);
  }
}
function fixture(disease = cold) {
  const state = { rng: 0, failTarget: false, loseTargetAck: false, failResult: false, loseIntentAck: false };
  const messages = new Map(),
    warnings = [],
    actors = new Map();
  globalThis.game = {
    ready: false,
    user: { id: "gc", isGM: true },
    time: { worldTime: 100 },
    messages,
    actors: [],
    combats: [],
    settings: { get: () => ({}) }
  };
  globalThis.foundry = {
    utils: { escapeHTML, randomID: () => `id${++serial}` },
    applications: { api: { DialogV2: { input: async () => null } } }
  };
  globalThis.ui = { notifications: { warn: message => warnings.push(message), info() {} } };
  globalThis.Roll = class {
    constructor(formula) {
      this.formula = formula;
    }
    async evaluate() {
      state.rng++;
      this.total = 2;
      this._evaluated = true;
      return this;
    }
    toJSON() {
      return { formula: this.formula, total: this.total, _evaluated: this._evaluated };
    }
    static fromJSON(json) {
      return Object.assign(new this(""), JSON.parse(json));
    }
  };
  const actor = name => ({
    uuid: `Actor.${name}`,
    name,
    type: "agent",
    isOwner: true,
    effects: [],
    items: [],
    flags: {},
    system: { hazards: hazardState({}) },
    toObject() {
      return structuredClone({ system: this.system, flags: this.flags });
    },
    async update(changes) {
      const effect = Object.hasOwn(changes, "system.==hazards");
      if (this === target && effect && state.failTarget) {
        state.failTarget = false;
        throw Error("Target write interrupted");
      }
      patch(this, changes);
      if (this === target && effect && state.loseTargetAck) {
        state.loseTargetAck = false;
        throw Error("Target response lost");
      }
      return this;
    }
  });
  const source = actor("source"),
    target = actor("target"),
    other = actor("other");
  const entry = exposurePlan(hazardState({}), disease, { id: "carrier", worldTime: 0, onsetRoll: 1 }).entry;
  source.system.hazards.contagions.carrier = { ...entry, phase: "secondary", doses: 6 };
  for (const a of [source, target, other]) actors.set(a.uuid, a);
  game.actors = [...actors.values()];
  globalThis.fromUuid = async uuid => actors.get(uuid) ?? messages.get(uuid.replace(/^ChatMessage\./, "")) ?? null;
  globalThis.ChatMessage = {
    getSpeaker: ({ actor }) => ({ actor: actor.uuid }),
    getWhisperRecipients: () => [game.user],
    async create(data) {
      const message = {
        ...structuredClone(data),
        id: data._id ?? `id${++serial}`,
        author: game.user,
        async update(changes) {
          if (Object.hasOwn(changes, "content") && state.failResult) {
            state.failResult = false;
            throw Error("Result post interrupted");
          }
          patch(this, changes);
          return this;
        }
      };
      message.uuid = `ChatMessage.${message.id}`;
      messages.set(message.id, message);
      if (data.flags?.spycraft2?.contagionTransmission && state.loseIntentAck) {
        state.loseIntentAck = false;
        throw Error("Intent response lost");
      }
      return message;
    }
  };
  const send = (extra = {}) =>
    transmitContagion(source, "carrier", {
      targetUuid: target.uuid,
      route: "contact",
      exposureId: "exposure",
      ...extra
    });
  const pending = () => transmissionRecords(source.uuid, messages).exposure;
  return { state, source, target, other, messages, warnings, send, pending };
}

test("transmission requires a contagious disease and the contact or inhalation threshold", () => {
  assert.equal(transmissionPlan(cold, { route: "contact" }).contagion.name, cold.name);
  assert.deepEqual(transmissionPlan(cold, { route: "inhalation", distanceFeet: 100, rounds: 10 }).route, {
    kind: "inhalation",
    distanceFeet: 100,
    rounds: 10
  });
  for (const input of [
    { route: "injury" },
    { route: "inhalation", distanceFeet: 101, rounds: 10 },
    { route: "inhalation", distanceFeet: 50, rounds: 9 },
    { route: "inhalation", distanceFeet: -1, rounds: 10 },
    { route: "inhalation", distanceFeet: NaN, rounds: 10 }
  ])
    assert.throws(() => transmissionPlan(cold, input));
  assert.throws(() => transmissionPlan({ ...cold, kind: "poison" }, { route: "contact" }));
  assert.throws(() => transmissionPlan({ ...cold, notes: [] }, { route: "contact" }));
});

test("a recipient starts primary incubation with one dose, independent of the carrier's stage and doses", async () => {
  const f = fixture();
  const event = await f.send();
  assert.equal(event.state, "completed");
  assert.equal(f.state.rng, 1);
  const infection = Object.values(f.target.system.hazards.contagions)[0];
  assert.equal(infection.phase, "primary");
  assert.equal(infection.doses, 1);
  assert.equal(infection.exposedAt, 100);
  assert.deepEqual(infection.primary, cold.primary);
  assert.equal(f.source.system.hazards.contagions.carrier.doses, 6);
  assert.deepEqual(f.messages.get(event.messageId).whisper, ["gc"]);
  assert.deepEqual(
    f.source.flags,
    {},
    "private recipients and onset history never go on player-readable carrier flags"
  );
});

test("an existing infection gets one extra dose without another onset roll or incubation reset", async () => {
  const f = fixture();
  f.target.system.hazards = exposurePlan(hazardState({}), cold, { id: "old", worldTime: 0, onsetRoll: 1 }).hazards;
  const due = f.target.system.hazards.contagions.old.dueAt;
  const event = await f.send();
  assert.equal(event.added, false);
  assert.equal(f.state.rng, 0);
  assert.equal(f.target.system.hazards.contagions.old.doses, 2);
  assert.equal(f.target.system.hazards.contagions.old.dueAt, due);
  assert.match(f.messages.get(event.messageId).content, /One additional dose/);
});

test("duplicate concurrent submissions share one exposure and original onset", async () => {
  const f = fixture();
  const [a, b] = await Promise.all([f.send(), f.send()]);
  assert.equal(a, b);
  assert.equal(f.state.rng, 1);
  assert.equal(Object.values(f.target.system.hazards.contagions)[0].doses, 1);
  await resumeContagionTransmission(f.source, "exposure");
  assert.equal(f.state.rng, 1);
  assert.equal(Object.values(f.target.system.hazards.contagions)[0].doses, 1);
});

test("a failed target write resumes its saved onset and original recipient after the carrier is cured", async () => {
  const f = fixture();
  f.state.failTarget = true;
  assert.equal(await f.send(), false);
  assert.equal(f.state.rng, 1);
  assert.equal(hazardsView(f.source).interruptedTransmissions.length, 1);
  f.source.system.hazards.contagions = {};
  f.source.flags.spycraft2 = { contagionTransmissions: { exposure: { ...f.pending(), targetUuid: f.other.uuid } } };
  // Player-editable fields cannot redirect the GC's private journal.
  const result = await resumeContagionTransmission(f.source, "exposure");
  assert.equal(result.state, "completed");
  assert.equal(f.state.rng, 1);
  assert.equal(Object.keys(f.target.system.hazards.contagions).length, 1);
  assert.equal(Object.keys(f.other.system.hazards.contagions).length, 0);
});

test("a lost target response and a lost intent response are recognized without repeating onset or dosage", async () => {
  const f = fixture();
  f.state.loseTargetAck = f.state.loseIntentAck = true;
  const result = await f.send();
  assert.equal(result.state, "completed");
  assert.equal(f.state.rng, 1);
  assert.equal(Object.values(f.target.system.hazards.contagions)[0].doses, 1);
});

test("an interrupted result resumes without a second dose, and Undo cannot make the same exposure apply again", async () => {
  const f = fixture();
  f.state.failResult = true;
  assert.equal(await f.send(), false);
  assert.equal(Object.values(f.target.system.hazards.contagions)[0].doses, 1);
  assert.equal(
    await discardContagionTransmission(f.source, "exposure", { note: "Cannot discard an applied event" }),
    false
  );
  await resumeContagionTransmission(f.source, "exposure");
  assert.equal(f.state.rng, 1);
  const note = [...f.messages.values()].find(message => message.flags?.spycraft2?.undo);
  await applyUndo(note);
  assert.equal(Object.keys(f.target.system.hazards.contagions).length, 0);
  assert.ok(f.target.flags.spycraft2.contagionExposures.exposure);
  await resumeContagionTransmission(f.source, "exposure");
  assert.equal(Object.keys(f.target.system.hazards.contagions).length, 0);
  assert.equal(f.state.rng, 1);
});

test("an unapplied exposure can be cancelled with its saved history and cannot later resume into an infection", async () => {
  const f = fixture();
  f.state.failTarget = true;
  await f.send();
  const result = await discardContagionTransmission(f.source, "exposure", { note: "Contact was ruled out" });
  assert.equal(result.cancelled, true);
  await resumeContagionTransmission(f.source, "exposure");
  assert.equal(Object.keys(f.target.system.hazards.contagions).length, 0);
  assert.equal(f.state.rng, 1);
});

test("a forged player journal cannot authorize the GC to apply an exposure", async () => {
  const f = fixture();
  f.state.failTarget = true;
  await f.send();
  f.messages.get(f.pending().messageId).author = { id: "player", isGM: false };
  assert.equal(await resumeContagionTransmission(f.source, "exposure"), false);
  assert.equal(Object.keys(f.target.system.hazards.contagions).length, 0);
  assert.equal(f.state.rng, 1);
});

test("cancelled forms, player calls, invalid inhalation and one-time immunity make no journal or onset roll", async () => {
  const f = fixture();
  assert.equal(await transmitContagion(f.source, "carrier"), null);
  game.user.isGM = false;
  assert.equal(await f.send(), false);
  game.user.isGM = true;
  assert.equal(await f.send({ route: "inhalation", distanceFeet: 100, rounds: 9 }), false);
  assert.equal(f.messages.size, 0);
  assert.equal(f.state.rng, 0);
  const chickenpox = CONTAGIONS.find(row => row.name === "Chickenpox");
  const once = fixture(chickenpox);
  once.target.system.hazards.recovered.push("Chickenpox");
  assert.equal(await once.send(), false);
  assert.equal(once.messages.size, 0);
  assert.equal(once.state.rng, 0);
});
