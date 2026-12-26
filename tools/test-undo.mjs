import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

globalThis.foundry = { utils: { escapeHTML } };
globalThis.game = { combats: [], user: { id: "gm", isGM: true }, i18n: { localize: String } };
const { flatten, differences, snapshot, undoEntry, movedSince, restoreUpdate, poolsGivenBack, applyUndo } =
  await import("../module/apps/undo.mjs");

const makeActor = (system, flags = {}) => {
  const actor = {
    uuid: "Actor.g",
    name: "Guard",
    isOwner: true,
    system,
    flags: { spycraft2: flags },
    effects: [],
    toObject() {
      return structuredClone({ system: this.system, flags: this.flags });
    },
    async update(change) {
      for (const [path, value] of Object.entries(change)) {
        const keys = path.split(".");
        let target = this;
        for (const key of keys.slice(0, -1)) target = target[key] ??= {};
        const last = keys.at(-1);
        if (last.startsWith("-=")) delete target[last.slice(2)];
        else if (last.startsWith("==")) target[last.slice(2)] = value;
        else target[last] = value;
      }
    },
    async deleteEmbeddedDocuments(_type, ids) {
      this.effects = this.effects.filter(effect => !ids.includes(effect.id));
    },
    async createEmbeddedDocuments(_type, rows) {
      this.effects.push(...rows.map(row => ({ id: row._id, ...row, toObject: () => row })));
    }
  };
  actor.effects.get = id => actor.effects.find(effect => effect.id === id);
  return actor;
};

test("Undo marks only the linked save for the restored character and preserves its consumed result", async () => {
  const keptMessages = game.messages;
  const keptCombats = game.combats;
  const keptFromUuid = globalThis.fromUuid;
  const actor = makeActor({ damageTrack: { accumulated: 0 } });
  const before = snapshot(actor);
  actor.system.damageTrack.accumulated = 8;
  const entry = undoEntry(actor, before, snapshot(actor));
  const cards = new Map(
    ["save", "other"].map(id => [
      id,
      {
        id,
        isAuthor: true,
        flags: { spycraft2: { actorUuid: id === "save" ? actor.uuid : "Actor.other", hazardSave: { resolved: true } } },
        async update(patch) {
          this.flags.spycraft2.resultUndone = patch["flags.spycraft2.resultUndone"];
        }
      }
    ])
  );
  try {
    game.combats = [];
    game.messages = cards;
    globalThis.fromUuid = async () => actor;
    const note = {
      id: "undo-save",
      author: game.user,
      flags: {
        spycraft2: {
          undo: {
            entries: [entry],
            resultCards: [
              { messageId: "save", actorUuid: actor.uuid },
              { messageId: "other", actorUuid: actor.uuid }
            ]
          }
        }
      },
      async update() {
        this.flags.spycraft2.undo.done = true;
      }
    };
    await applyUndo(note);
    assert.equal(actor.system.damageTrack.accumulated, 0);
    assert.equal(cards.get("save").flags.spycraft2.resultUndone, true);
    assert.equal(cards.get("save").flags.spycraft2.hazardSave.resolved, true);
    assert.equal(cards.get("other").flags.spycraft2.resultUndone, undefined);
    assert.equal(await applyUndo(note), null);
  } finally {
    game.messages = keptMessages;
    game.combats = keptCombats;
    globalThis.fromUuid = keptFromUuid;
  }
});

test("only what a step changed is kept, with arrays and null as whole values", () => {
  assert.deepEqual(flatten({ a: { b: 1, c: [1, 2], d: null }, e: "x" }), {
    "a.b": 1,
    "a.c": [1, 2],
    "a.d": null,
    e: "x"
  });
  const diff = differences({ "a.b": 1, "a.c": [1, 2], keep: 5 }, { "a.b": 3, "a.c": [1, 2], keep: 5, fresh: true });
  assert.deepEqual(diff, { restore: { "a.b": 1 }, unset: ["fresh"], expect: { "a.b": 3, fresh: true }, whole: [] });
});

test("a step's writes, new conditions and tracker changes are put back by Undo", async () => {
  const actor = makeActor({ vitality: { value: 20, max: 20 }, wounds: { value: 12, max: 12 } });
  const combatant = {
    id: "c1",
    actor,
    parent: { id: "fight" },
    defeated: false,
    initiative: 14,
    async update(change) {
      Object.assign(this, change);
    }
  };
  const fight = { id: "fight", combatants: Object.assign([combatant], { get: () => combatant }) };
  game.combats = Object.assign([fight], { get: () => fight });
  const before = snapshot(actor);
  assert.equal(undoEntry(actor, before, snapshot(actor)), null, "nothing changed, nothing to undo");

  await actor.update({
    "system.vitality.value": 0,
    "system.wounds.value": 9,
    "flags.spycraft2.nonLethal": { subdual: 4 }
  });
  actor.effects.push({ id: "e1", toObject: () => ({ _id: "e1" }) });
  combatant.defeated = true;
  const entry = undoEntry(actor, before, snapshot(actor));
  assert.deepEqual(entry.restore, [
    ["system.vitality.value", 20],
    ["system.wounds.value", 12]
  ]);
  assert.deepEqual(entry.unset, ["flags.spycraft2.nonLethal"]);
  assert.deepEqual(entry.created, ["e1"]);
  // Only the field the step changed, with what it left: the Count and fluid state are not part of this step.
  assert.deepEqual(entry.combatants, [{ combat: "fight", id: "c1", defeated: false, left: { defeated: true } }]);
  assert.deepEqual(restoreUpdate(entry), {
    "system.vitality.value": 20,
    "system.wounds.value": 12,
    "flags.spycraft2.-=nonLethal": null
  });
  assert.deepEqual(movedSince(entry, actor.toObject()), []);

  globalThis.fromUuid = async () => actor;
  const card = {
    isAuthor: true,
    flags: { spycraft2: { damageAppliedBy: { k1: { targetUuid: "Actor.g" }, k2: { targetUuid: "Actor.other" } } } },
    updates: [],
    async update(change) {
      this.updates.push(change);
    }
  };
  game.messages = { get: () => card };
  const note = {
    author: game.user,
    flags: {
      spycraft2: {
        undo: { label: "7 lethal", entries: [entry], damageCard: { messageId: "m", targetUuid: "Actor.g" } }
      }
    },
    async update(change) {
      this.changed = change;
    }
  };
  assert.deepEqual(await applyUndo(note), ["Guard"]);
  assert.deepEqual([actor.system.vitality.value, actor.system.wounds.value], [20, 12]);
  assert.equal(actor.flags.spycraft2.nonLethal, undefined);
  assert.equal(actor.effects.length, 0);
  assert.equal(combatant.defeated, false);
  assert.deepEqual(card.updates, [{ "flags.spycraft2.damageAppliedBy.-=k1": null }], "the card may be applied again");
  assert.deepEqual(note.changed, { "flags.spycraft2.undo.done": true });
  note.flags.spycraft2.undo.done = true;
  assert.equal(await applyUndo(note), null, "a note undoes once");
  // A note that recorded its own mark takes that one off, not the newest mark for the same target.
  await actor.update({ "system.vitality.value": 0 });
  card.updates = [];
  card.flags.spycraft2.damageAppliedBy = {
    first00001: { targetUuid: "Actor.g" },
    later00002: { targetUuid: "Actor.g" }
  };
  const own = {
    author: game.user,
    flags: {
      spycraft2: {
        undo: {
          label: "7 lethal",
          entries: [undoEntry(actor, before, snapshot(actor))],
          damageCard: { messageId: "m", targetUuid: "Actor.g", entryId: "first00001" }
        }
      }
    },
    async update() {}
  };
  await applyUndo(own);
  assert.deepEqual(card.updates, [{ "flags.spycraft2.damageAppliedBy.-=first00001": null }]);
});

test("Undo notices a value that moved again after the step", () => {
  const entry = {
    expect: [
      ["system.vitality.value", 5],
      ["system.wounds.value", 9]
    ]
  };
  assert.deepEqual(movedSince(entry, { system: { vitality: { value: 2 }, wounds: { value: 9 } } }), [
    "system.vitality.value"
  ]);
});

test("an empty record that a step filled is put back whole, and the note survives a chat message's key expansion", async () => {
  // A standard NPC's first Damage save: the track goes from nothing to a record with parts.
  const actor = makeActor({ damageTrack: null, wounds: { value: 3 } });
  const before = snapshot(actor);
  actor.system.damageTrack = { accumulated: 9, failed: 1 };
  const entry = undoEntry(actor, before, snapshot(actor));
  assert.deepEqual(entry.whole, ["system.damageTrack"]);
  assert.deepEqual(restoreUpdate(entry), { "system.==damageTrack": null }, "one key, no parts removed beside it");
  // Stored on a chat message, dotted keys inside objects become nests; pairs do not.
  const stored = JSON.parse(JSON.stringify(entry));
  assert.deepEqual(movedSince(stored, actor.toObject()), [], "nothing moved, so Undo does not ask");
  actor.system.damageTrack.accumulated = 12;
  assert.deepEqual(movedSince(stored, actor.toObject()), ["system.damageTrack.accumulated"]);
  await actor.update(restoreUpdate(stored));
  assert.equal(actor.system.damageTrack, null);

  // The reverse: a record a step cleared comes back with its parts.
  const full = makeActor({ promotion: { scene: 2, by: "gc" } });
  const was = snapshot(full);
  full.system.promotion = null;
  const cleared = undoEntry(full, was, snapshot(full));
  assert.deepEqual(restoreUpdate(cleared), { "system.==promotion": { scene: 2, by: "gc" } });
});

test("two presses of one Undo run once; a fluid initiative event the step logged is taken back", async () => {
  const actor = makeActor({ vitality: { value: 20 } });
  const combatant = {
    id: "c1",
    actor,
    parent: { id: "fight" },
    defeated: false,
    initiative: 10,
    flags: {},
    updates: [],
    async update(change) {
      this.updates.push(change);
    }
  };
  const fight = { id: "fight", combatants: Object.assign([combatant], { get: () => combatant }) };
  game.combats = Object.assign([fight], { get: () => fight });
  const before = snapshot(actor);
  actor.system.vitality.value = 4;
  combatant.flags = { spycraft2: { fluid: { modifiers: [{ id: "wounds", value: -2 }] } } };
  const entry = undoEntry(actor, before, snapshot(actor));
  globalThis.fromUuid = async () => actor;
  game.messages = { get: () => null };
  let marked = 0;
  const note = {
    id: "note1",
    author: game.user,
    flags: { spycraft2: { undo: { label: "x", entries: [entry] } } },
    async update() {
      marked += 1;
    }
  };
  const [first, second] = await Promise.all([applyUndo(note), applyUndo(note)]);
  assert.deepEqual([first, second], [["Guard"], null]);
  assert.equal(marked, 1);
  assert.deepEqual(combatant.updates, [{ "flags.spycraft2.-=fluid": null }]);
  game.combats = [];
});

test("a record the step created is removed at its own key, leaving no empty shell", () => {
  const before = flatten({ flags: { spycraft2: { damageEvents: {}, kept: 1 } } }),
    after = flatten({
      flags: { spycraft2: { damageEvents: { ev1: { version: 1, request: { amount: 6 }, context: {} } }, kept: 1 } }
    });
  const found = differences(before, after);
  assert.deepEqual(found.unset, ["flags.spycraft2.damageEvents.ev1"]);
  assert.deepEqual(found.restore, {});
  // No record at all before: the first new key under what existed is the one removed.
  const fresh = differences(flatten({ flags: { spycraft2: { kept: 1 } } }), after);
  assert.deepEqual(fresh.unset, ["flags.spycraft2.damageEvents"]);
});

test("a pool that moved again gets back what the step took, not its old number", () => {
  const entry = {
    restore: [
      ["system.vitality.value", 6],
      ["system.wounds.value", 19]
    ],
    expect: [
      ["system.vitality.value", 0],
      ["system.wounds.value", 15]
    ]
  };
  // The maximums rose from 6 and 19 to 18 and 20, and the values followed to 12 and 16.
  const raised = { system: { vitality: { value: 12, max: 18 }, wounds: { value: 16, max: 20 } } };
  assert.deepEqual(poolsGivenBack(entry, raised), { "system.vitality.value": 18, "system.wounds.value": 20 });
  // Untouched since the step: the plain restore stands.
  const still = { system: { vitality: { value: 0, max: 6 }, wounds: { value: 15, max: 19 } } };
  assert.deepEqual(poolsGivenBack(entry, still), {});
});

/**
 * An agent that keeps its action dice as the real document does: a stored value and a paid checkpoint underneath, a
 * balance shown from those and the roll ledger, and an update that reads a bare value as a new balance.
 */
async function diceAgent(dice) {
  const { encodeRollBalance, rollBalance } = await import("../module/rules/roll-ledger.mjs");
  const source = { system: { actionDice: { value: dice } }, flags: { spycraft2: {} } };
  const actor = {
    uuid: "Actor.agent",
    name: "Agent",
    isOwner: true,
    effects: Object.assign([], { get: () => null }),
    stored: source,
    toObject: () => structuredClone(source),
    prepare() {
      this.flags = structuredClone(source.flags);
      this.system = { ...structuredClone(source.system), _source: source.system };
      this.system.actionDice.value = rollBalance(this, source.system.actionDice.value);
    },
    async update(changes) {
      for (const [path, value] of Object.entries(encodeRollBalance(this, changes))) {
        const keys = path.split("."),
          last = keys.pop(),
          target = keys.reduce((at, key) => (at[key] ??= {}), source);
        if (last.startsWith("-=")) delete target[last.slice(2)];
        else target[last] = value;
      }
      this.prepare();
    },
    /** A roll boost: a row in the ledger and nothing else. */
    boostRoll(id, count = 1) {
      return this.update({
        [`flags.spycraft2.actionDiePayments.${id}`]: {
          id,
          ledger: 1,
          actorUuid: this.uuid,
          state: "spent",
          payments: [{ count }]
        }
      });
    }
  };
  actor.prepare();
  return actor;
}

/** Run a step under withUndo and hand back its note, ready for applyUndo; `asked` counts the confirmations shown. */
async function diceStep(actor, work) {
  const { withUndo } = await import("../module/apps/undo.mjs");
  const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
  const posted = [],
    asked = [];
  globalThis.ChatMessage = { create: async data => (posted.push(data), data), getWhisperRecipients: () => [] };
  globalThis.fromUuid = async () => actor;
  globalThis.ui = { notifications: { warn: () => null, info: () => null } };
  game.messages = { get: () => null };
  game.combats = [];
  systemDialog.confirm = async options => (asked.push(options), true);
  await withUndo([actor], "Step", work);
  assert.equal(posted.length, 1, "the step leaves one Undo note");
  return { note: { id: `note-${Math.random()}`, author: game.user, flags: posted[0].flags, async update() {} }, asked };
}

test("undoing an action-die spend keeps the dice spent on rolls since (#634)", async () => {
  const { payLockedActionDice } = await import("../module/services/transactions.mjs");
  const agent = await diceAgent(2);
  const { note, asked } = await diceStep(agent, () => payLockedActionDice(agent, 1, async () => null));
  assert.equal(agent.system.actionDice.value, 1);
  await agent.boostRoll("boost1");
  assert.equal(agent.system.actionDice.value, 0);
  await applyUndo(note);
  // The step's one die comes back; the die boosted onto a roll afterwards stays spent.
  assert.equal(agent.system.actionDice.value, 1);
  assert.equal(asked.length, 0, "nothing the step wrote has changed, so there is nothing to confirm");
});

test("undoing a dice adjustment keeps later roll spends, and a roll spent before the step is restored exactly (#634)", async () => {
  // Starting dice raised from 2 to 4, then two spent on rolls: taking the raise back leaves none.
  const raised = await diceAgent(2);
  const raise = await diceStep(raised, () => raised.update({ "system.actionDice.value": 4 }));
  await raised.boostRoll("boost1");
  await raised.boostRoll("boost2");
  assert.equal(raised.system.actionDice.value, 2);
  await applyUndo(raise.note);
  assert.equal(raised.system.actionDice.value, 0);

  // Every die spent after a raise of two, three on a roll and the last on a paid step: the dice already used stay
  // used, so the agent owes the two that are taken back.
  const { payLockedActionDice } = await import("../module/services/transactions.mjs");
  const owing = await diceAgent(2);
  const gain = await diceStep(owing, () => owing.update({ "system.actionDice.value": 4 }));
  await owing.boostRoll("boost1", 3);
  await payLockedActionDice(owing, 1, async () => null);
  assert.equal(owing.system.actionDice.value, 0);
  await applyUndo(gain.note);
  assert.equal(owing.system.actionDice.value, -2);
  assert.equal(owing.stored.system.actionDice.value, 0, "the stored value never goes below zero");
  assert.equal(gain.asked.length, 1, "the paid step wrote the balance again, so Undo asks first");
  assert.match(gain.asked[0].content, /vitality, wounds and action dice it took/);

  // A roll boosted before the step, nothing since: both stored fields go back to exactly what they were.
  const exact = await diceAgent(3);
  await exact.boostRoll("early");
  const was = exact.toObject();
  const spend = await diceStep(exact, () => exact.update({ "system.actionDice.value": 1 }));
  assert.equal(exact.system.actionDice.value, 1);
  await applyUndo(spend.note);
  assert.equal(exact.system.actionDice.value, 2);
  assert.equal(exact.stored.system.actionDice.value, was.system.actionDice.value);
  assert.equal(exact.stored.flags.spycraft2.rollDicePaid ?? 0, was.flags.spycraft2.rollDicePaid ?? 0);
});

test("undoing a first spend leaves a later spend on the same turn in place", async () => {
  const actor = makeActor({ vitality: { value: 20 } });
  const combatant = {
    id: "c1",
    name: "Guard",
    actor,
    parent: { id: "fight" },
    defeated: false,
    initiative: 10,
    flags: { spycraft2: { actions: { half: 2 } } },
    updates: [],
    async update(change) {
      this.updates.push(change);
    }
  };
  const fight = { id: "fight", combatants: Object.assign([combatant], { get: () => combatant }) };
  game.combats = Object.assign([fight], { get: () => fight });
  const before = snapshot(actor);
  combatant.flags = { spycraft2: { actions: { half: 1 } } };
  const entry = undoEntry(actor, before, snapshot(actor));
  // A second spend after the step: the first one's Undo must not hand both half actions back.
  combatant.flags = { spycraft2: { actions: { half: 0 } } };
  globalThis.fromUuid = async () => actor;
  game.messages = { get: () => null };
  let warned = 0;
  globalThis.ui = { notifications: { warn: () => (warned += 1), info: () => null } };
  const note = {
    id: "note2",
    author: game.user,
    flags: { spycraft2: { undo: { label: "x", entries: [entry] } } },
    async update() {}
  };
  await applyUndo(note);
  assert.equal(warned, 1);
  assert.ok(combatant.updates.every(change => !Object.keys(change).some(key => key.includes("actions"))));
  game.combats = [];
});

test("undoing an action spend leaves a later Count change and fluid event in place", async () => {
  const actor = makeActor({ vitality: { value: 20 } });
  const combatant = {
    id: "c1",
    name: "Guard",
    actor,
    parent: { id: "fight" },
    defeated: false,
    initiative: 12,
    flags: { spycraft2: { actions: { half: 2 } } },
    updates: [],
    async update(change) {
      this.updates.push(change);
    }
  };
  const fight = { id: "fight", combatants: Object.assign([combatant], { get: () => combatant }) };
  game.combats = Object.assign([fight], { get: () => fight });
  const before = snapshot(actor);
  combatant.flags = { spycraft2: { actions: { half: 1 } } };
  const entry = undoEntry(actor, before, snapshot(actor));
  // Later in the turn a fluid event moves the Count; the spend's Undo must keep it.
  combatant.initiative = 8;
  combatant.flags.spycraft2.fluid = { modifiers: [{ id: "x", value: -4 }] };
  globalThis.fromUuid = async () => actor;
  game.messages = { get: () => null };
  globalThis.ui = { notifications: { warn: () => null, info: () => null } };
  const note = {
    id: "note3",
    author: game.user,
    flags: { spycraft2: { undo: { label: "x", entries: [entry] } } },
    async update() {}
  };
  await applyUndo(note);
  assert.deepEqual(combatant.updates, [{ "flags.spycraft2.==actions": { half: 2 } }]);
  game.combats = [];
});

test("a player's note restores only that player's characters and character paths, never mission-wide parts", async () => {
  const { trustedRecord } = await import("../module/apps/undo.mjs");
  const player = { id: "p", isGM: false };
  globalThis.fromUuidSync = uuid => ({
    testUserPermission: (user, level) => uuid === "Actor.mine" && level === "OWNER"
  });
  const record = {
    label: "x",
    gcDice: 3,
    placedTokens: { ids: ["t"] },
    entries: [
      {
        uuid: "Actor.mine",
        restore: [
          ["system.vitality.value", 5],
          ["ownership.default", 3]
        ],
        expect: [],
        unset: ["name"]
      },
      { uuid: "Actor.theirs", restore: [["system.vitality.value", 5]], expect: [] }
    ]
  };
  const kept = trustedRecord(record, player);
  assert.equal(kept.gcDice, undefined);
  assert.equal(kept.placedTokens, undefined);
  assert.deepEqual(
    kept.entries.map(entry => [entry.uuid, entry.restore, entry.unset]),
    [["Actor.mine", [["system.vitality.value", 5]], []]]
  );
  assert.equal(trustedRecord(record, { isGM: true }), record, "a GC's own note is taken as written");
  delete globalThis.fromUuidSync;
});

/**
 * A table for the trust tests: a player who owns one of two characters, a fight both are in, and chat cards by id.
 * The GC's client runs Undo. Every combatant and card keeps the updates it was sent.
 */
function trustTable(t, cards = {}) {
  const kept = {
    combats: game.combats,
    messages: game.messages,
    fromUuid: globalThis.fromUuid,
    fromUuidSync: globalThis.fromUuidSync,
    ui: globalThis.ui
  };
  t.after(() => {
    game.combats = kept.combats;
    game.messages = kept.messages;
    globalThis.fromUuid = kept.fromUuid;
    globalThis.fromUuidSync = kept.fromUuidSync;
    globalThis.ui = kept.ui;
  });
  const player = { id: "p", isGM: false },
    gc = { id: "gm", isGM: true };
  const owners = (...users) =>
    function (user, level) {
      return level === "OWNER" && (user.isGM || users.includes(user));
    };
  const character = (uuid, name, ...users) =>
    Object.assign(makeActor({ vitality: { value: 20, max: 20 } }), {
      uuid,
      name,
      testUserPermission: owners(...users)
    });
  const mine = character("Actor.mine", "Agent", player),
    theirs = character("Actor.theirs", "Rival");
  const actors = new Map([mine, theirs].map(actor => [actor.uuid, actor]));
  const fighter = (id, actor) => ({
    id,
    actor,
    parent: { id: "fight" },
    defeated: false,
    initiative: 10,
    flags: {},
    updates: [],
    testUserPermission: actor.testUserPermission,
    async update(change) {
      this.updates.push(change);
    }
  });
  const fighters = new Map([fighter("c-mine", mine), fighter("c-theirs", theirs)].map(row => [row.id, row]));
  const fight = { id: "fight", combatants: Object.assign([...fighters.values()], { get: id => fighters.get(id) }) };
  const messages = new Map(
    Object.entries(cards).map(([id, { by, flags }]) => {
      const author = by === "player" ? player : gc;
      return [
        id,
        {
          id,
          author,
          isAuthor: author === gc,
          flags: { spycraft2: flags },
          updates: [],
          testUserPermission: owners(author),
          async update(change) {
            this.updates.push(change);
          }
        }
      ];
    })
  );
  game.combats = Object.assign([fight], { get: id => (id === "fight" ? fight : undefined) });
  game.messages = messages;
  globalThis.fromUuid = async uuid => actors.get(uuid) ?? null;
  globalThis.fromUuidSync = uuid => actors.get(uuid) ?? null;
  const warnings = [];
  globalThis.ui = { notifications: { warn: text => warnings.push(text), info: () => null } };
  const note = (author, undo) => ({
    id: `note-${Math.random()}`,
    author,
    flags: { spycraft2: { undo } },
    changes: [],
    async update(change) {
      this.changes.push(change);
    }
  });
  const entry = (actor, more = {}) => ({
    uuid: actor.uuid,
    name: actor.name,
    restore: [],
    expect: [],
    unset: [],
    ...more
  });
  return { player, gc, mine, theirs, fighters, messages, warnings, note, entry };
}

test("a player's note cannot reach another character's combatant or a card about another character (#647)", async t => {
  const { trustedRecord } = await import("../module/apps/undo.mjs");
  const table = trustTable(t, {
    treated: {
      by: "gc",
      flags: { actorUuid: "Actor.theirs", firstAid: { patientUuid: "Actor.theirs", name: "Rival" } }
    },
    save: { by: "gc", flags: { actorUuid: "Actor.theirs", pendingSave: { dc: 15 } } },
    damage: {
      by: "gc",
      flags: { actorUuid: "Actor.theirs", damageAppliedBy: { entry0001: { targetUuid: "Actor.theirs" } } }
    }
  });
  const undo = {
    label: "x",
    entries: [
      table.entry(table.mine, {
        combatants: [{ combat: "fight", id: "c-theirs", defeated: true, initiative: 99, fluid: { modifiers: [] } }]
      })
    ],
    cardMarks: [{ messageId: "treated", key: "firstAid", flavor: "Changed heading" }],
    closeSaves: ["save"],
    damageCard: { messageId: "damage", targetUuid: "Actor.theirs", entryId: "entry0001" }
  };
  const kept = trustedRecord(undo, table.player);
  assert.deepEqual(kept.entries[0].combatants, []);
  assert.deepEqual([kept.cardMarks, kept.closeSaves, kept.damageCard], [[], [], null]);
  // The GC presses Undo on the player's note: the player's own character is still named, and nothing else is written.
  assert.deepEqual(await applyUndo(table.note(table.player, undo)), ["Agent"]);
  assert.deepEqual(table.fighters.get("c-theirs").updates, []);
  for (const id of ["treated", "save", "damage"]) assert.deepEqual(table.messages.get(id).updates, [], id);
});

test("a player's note keeps the player's own combatant and the cards that are the player's to change (#647)", async t => {
  const { trustedRecord } = await import("../module/apps/undo.mjs");
  const table = trustTable(t, {
    own: { by: "player", flags: { actorUuid: "Actor.mine", criticalDeclined: { cost: 1 } } },
    // A card the GC wrote about the player's character.
    treated: { by: "gc", flags: { actorUuid: "Actor.mine", firstAid: { patientUuid: "Actor.mine", name: "Agent" } } },
    save: { by: "gc", flags: { actorUuid: "Actor.mine", pendingSave: { dc: 15 } } },
    damage: {
      by: "gc",
      flags: {
        actorUuid: "Actor.theirs",
        damageAppliedBy: { entry0001: { targetUuid: "Actor.mine" }, entry0002: { targetUuid: "Actor.theirs" } }
      }
    }
  });
  const row = { combat: "fight", id: "c-mine", defeated: true, left: { defeated: false } };
  const undo = {
    label: "x",
    entries: [table.entry(table.mine, { combatants: [row] })],
    cardMarks: [
      { messageId: "own", key: "criticalDeclined", flavor: "Earlier heading", whileOpen: true, left: { cost: 1 } },
      { messageId: "treated", key: "firstAid", flavor: "Changed heading" },
      // Not a mark a step sets and Undo clears, and a path into another record.
      { messageId: "treated", key: "actorUuid" },
      { messageId: "save", key: "pendingSave.rolled" }
    ],
    closeSaves: ["save"],
    damageCard: { messageId: "damage", targetUuid: "Actor.mine", entryId: "entry0001" }
  };
  const kept = trustedRecord(undo, table.player);
  assert.deepEqual(kept.entries[0].combatants, [row]);
  assert.deepEqual(kept.cardMarks, [
    // The player may set the heading of a card the player wrote; on the GC's card only the mark comes off.
    { messageId: "own", key: "criticalDeclined", left: { cost: 1 }, whileOpen: true, flavor: "Earlier heading" },
    { messageId: "treated", key: "firstAid" }
  ]);
  assert.deepEqual(kept.closeSaves, ["save"]);
  assert.deepEqual(kept.damageCard, { messageId: "damage", targetUuid: "Actor.mine", entryId: "entry0001" });
  // A mark on that card for another target is not this note's to take off: the note is read as one without a mark.
  assert.deepEqual(
    trustedRecord({ ...undo, damageCard: { ...undo.damageCard, entryId: "entry0002" } }, table.player).damageCard,
    {
      messageId: "damage",
      targetUuid: "Actor.mine"
    }
  );
  assert.deepEqual(await applyUndo(table.note(table.player, undo)), ["Agent"]);
  assert.deepEqual(table.fighters.get("c-mine").updates, [{ defeated: true }]);
  assert.deepEqual(table.messages.get("own").updates, [
    { "flags.spycraft2.-=criticalDeclined": null, flavor: "Earlier heading" }
  ]);
  assert.deepEqual(table.messages.get("treated").updates, [{ "flags.spycraft2.-=firstAid": null }]);
  assert.deepEqual(table.messages.get("save").updates, [{ "flags.spycraft2.pendingSave.rolled": true }]);
  assert.deepEqual(table.messages.get("damage").updates, [{ "flags.spycraft2.damageAppliedBy.-=entry0001": null }]);
});

test("a note whose author no longer exists is not trusted and stays as it is (#647)", async t => {
  const { trustedRecord } = await import("../module/apps/undo.mjs");
  const table = trustTable(t, {
    treated: {
      by: "gc",
      flags: { actorUuid: "Actor.theirs", firstAid: { patientUuid: "Actor.theirs", name: "Rival" } }
    }
  });
  const undo = {
    label: "x",
    gcDice: 2,
    entries: [
      table.entry(table.theirs, {
        restore: [["system.vitality.value", 1]],
        combatants: [{ combat: "fight", id: "c-theirs", defeated: true }]
      })
    ],
    cardMarks: [{ messageId: "treated", key: "firstAid" }]
  };
  for (const author of [null, undefined])
    assert.deepEqual(trustedRecord(undo, author), { label: "x", done: undefined, entries: [] });
  const note = table.note(null, undo);
  assert.equal(await applyUndo(note), false);
  assert.match(table.warnings.join(" "), /no longer exists/);
  assert.deepEqual(note.changes, [], "the note is not marked done");
  assert.equal(table.theirs.system.vitality.value, 20);
  assert.deepEqual(table.fighters.get("c-theirs").updates, []);
  assert.deepEqual(table.messages.get("treated").updates, []);
});

test("after Undo of a player's own damage application the same card applies again (#633)", async t => {
  const { beginDamageApplication, finishDamageApplication, damageApplicationUndo, damageApplications } =
    await import("../module/documents/actor/damage-applications.mjs");
  const keptUtils = foundry.utils;
  foundry.utils = { ...keptUtils, randomID: () => `attempt${Math.random().toString(36).slice(2, 10)}` };
  t.after(() => (foundry.utils = keptUtils));
  const table = trustTable(t);
  const actor = table.mine,
    check = { actorUuid: "Actor.theirs", effectiveTotal: 9, sourceAttack: { claimId: "hit1", hitIndex: 1 } },
    input = { targetUuid: actor.uuid, damage: 9, kind: "lethal" };
  const apply = async () => {
    const before = snapshot(actor);
    const lease = await beginDamageApplication(actor, check, "card1", input);
    actor.system.vitality.value -= 9;
    const entry = undoEntry(actor, before, snapshot(actor));
    await finishDamageApplication(lease, true, { undoEntry: entry });
    // The note as the player who owns the target leaves it.
    return table.note(table.player, {
      label: "9 lethal",
      entries: [entry],
      damageApplicationUndo: damageApplicationUndo(lease)
    });
  };
  const note = await apply();
  const [key] = Object.keys(damageApplications(actor));
  assert.equal(damageApplications(actor)[key].state, "complete");
  await assert.rejects(beginDamageApplication(actor, check, "card1", input), /already reached/);
  assert.deepEqual(await applyUndo(note), ["Agent"]);
  assert.equal(actor.system.vitality.value, 20);
  assert.equal(damageApplications(actor)[key].state, "undone", "the application row follows the Undo");
  await apply();
  assert.equal(actor.system.vitality.value, 11);
  assert.equal(damageApplications(actor)[key].state, "complete");

  // The receipt is kept only for a character the note restores and its author owns.
  const { trustedRecord } = await import("../module/apps/undo.mjs");
  const receipt = { actorUuid: "Actor.theirs", key, attempt: "a" };
  const foreign = {
    label: "x",
    entries: [table.entry(table.mine), table.entry(table.theirs)],
    damageApplicationUndo: receipt
  };
  assert.equal(trustedRecord(foreign, table.player).damageApplicationUndo, undefined);
  assert.equal(
    trustedRecord(
      { ...foreign, entries: [], damageApplicationUndo: { ...receipt, actorUuid: "Actor.mine" } },
      table.player
    ).damageApplicationUndo,
    undefined
  );
});

test("nested NPC saves follow their outer Undo, including effects completed before a later failure", async t => {
  const { withUndo } = await import("../module/apps/undo.mjs");
  const original = { messages: game.messages, ChatMessage: globalThis.ChatMessage, fromUuid: globalThis.fromUuid };
  t.after(() => {
    game.messages = original.messages;
    globalThis.ChatMessage = original.ChatMessage;
    globalThis.fromUuid = original.fromUuid;
  });
  for (const fails of [false, true]) {
    const actor = makeActor({ damageTrack: { accumulated: 0 } });
    const messages = new Map();
    game.messages = messages;
    const save = (id, actorUuid = actor.uuid, author = game.user.id) => ({
      id,
      author: { id: author },
      isAuthor: author === game.user.id,
      flags: { spycraft2: { actorUuid, npcDamageSave: { kind: "stress", damage: 8 } } },
      async update(change) {
        this.flags.spycraft2.resultUndone = change["flags.spycraft2.resultUndone"];
      }
    });
    messages.set("old", save("old"));
    globalThis.ChatMessage = {
      getWhisperRecipients: () => [],
      async create(data) {
        const note = {
          id: "nested-undo",
          author: game.user,
          ...data,
          async update() {
            this.flags.spycraft2.undo.done = true;
          }
        };
        messages.set(note.id, note);
        return note;
      }
    };
    const run = withUndo([actor], "Nested stress", async () => {
      actor.system.damageTrack.accumulated = 8;
      messages.set("nested", save("nested"));
      messages.set("other-author", save("other-author", actor.uuid, "other"));
      messages.set("other-actor", save("other-actor", "Actor.other"));
      if (fails) throw Error("later effect failed");
      return true;
    });
    if (fails) await assert.rejects(run, /later effect failed/);
    else assert.equal(await run, true);
    const note = messages.get("nested-undo");
    assert.deepEqual(note.flags.spycraft2.undo.resultCards, [{ messageId: "nested", actorUuid: actor.uuid }]);
    globalThis.fromUuid = async () => actor;
    await applyUndo(note);
    assert.equal(actor.system.damageTrack.accumulated, 0);
    assert.equal(messages.get("nested").flags.spycraft2.resultUndone, true);
    for (const id of ["old", "other-author", "other-actor"])
      assert.equal(messages.get(id).flags.spycraft2.resultUndone, undefined);
  }
});

test("a step that fails part way still leaves a note for what it wrote, then reports the failure", async () => {
  const { withUndo } = await import("../module/apps/undo.mjs");
  const actor = makeActor({ vitality: { value: 10 } });
  const posted = [];
  globalThis.ChatMessage = { create: async data => (posted.push(data), data), getWhisperRecipients: () => [] };
  await assert.rejects(
    withUndo([actor], "Spend", async () => {
      actor.system.vitality.value = 4;
      throw new Error("second write refused");
    }),
    /second write refused/
  );
  assert.equal(posted.length, 1);
  assert.match(posted[0].flags.spycraft2.undo.label, /stopped part way/);
});

test("Next scene can be taken back until a later scene begins", async () => {
  const { scenePeriodRevert } = await import("../module/services/periods.mjs");
  const change = { before: { scene: "s1", sceneSequence: 3 }, after: "s2" };
  assert.deepEqual(scenePeriodRevert({ scene: "s2", sceneSequence: 4, session: "x" }, change).target, {
    scene: "s1",
    sceneSequence: 3,
    session: "x"
  });
  // The very first scene had no period of its own.
  assert.deepEqual(
    scenePeriodRevert({ scene: "s2", sceneSequence: 1 }, { before: { scene: null, sceneSequence: null }, after: "s2" })
      .target,
    {}
  );
  assert.ok(scenePeriodRevert({ scene: "s3", sceneSequence: 5 }, change).reason);
  assert.match(
    scenePeriodRevert({ scene: "s2", sceneSequence: 4 }, change, { damaged: ["Guard"] }).reason,
    /logged in the new scene for Guard/
  );
  assert.ok(scenePeriodRevert({}, {}).reason);
});

test("a GC boost comes off its card only while the card stands as the boost left it (B-037)", async () => {
  const { cardBoostRefusal } = await import("../module/apps/undo.mjs");
  const boost = { messageId: "m", after: { boostTotal: 5, count: 1 } };
  const card = flags => ({ flags: { spycraft2: { boostTotal: 5, gcBoosts: [5], ...flags } } });
  assert.equal(cardBoostRefusal(card({}), boost), "");
  assert.match(cardBoostRefusal(null, boost), /gone/);
  assert.match(cardBoostRefusal(card({ attackResolution: { hit: true } }), boost), /settled/);
  assert.match(cardBoostRefusal(card({ resolved: true }), boost), /settled/);
  assert.match(cardBoostRefusal(card({ boostTotal: 9, gcBoosts: [5, 4] }), boost), /later boost/);
  const unconfirmed = { ...boost, before: { confirmed: null } };
  assert.equal(cardBoostRefusal(card({}), unconfirmed), "");
  assert.match(cardBoostRefusal(card({ successConfirmed: true }), unconfirmed), /confirmed since/);
});

test("a record written in the new scene is found on a sidebar actor or a token's actor", async () => {
  const { actorsRecordedInScene } = await import("../module/services/periods.mjs");
  const keep = { actors: game.actors, scenes: game.scenes };
  try {
    game.actors = [
      { name: "Sniper", system: { eagleEyeBoost: { scene: "s2" } } },
      { name: "Idle", system: { eagleEyeBoost: { scene: "s1" } } }
    ];
    game.scenes = [{ tokens: [{ actor: { name: "Guard", system: { damageTrack: { scene: "s2" } } } }] }];
    assert.deepEqual(actorsRecordedInScene("s2"), ["Sniper", "Guard"]);
    assert.deepEqual(actorsRecordedInScene("s9"), []);
  } finally {
    Object.assign(game, keep);
  }
});

test("an Undo note never restores or clears the approval log", () => {
  const item = { uuid: "Item.a", name: "Camera", system: { possessionApproved: false }, flags: { spycraft2: {} } };
  const before = snapshot(item);
  item.system = { possessionApproved: true };
  item.flags = { spycraft2: { approvalAudit: { possessionApproved: { userId: "p", approved: true, at: 1 } } } };
  const entry = undoEntry(item, before, snapshot(item));
  const update = restoreUpdate(entry);
  assert.deepEqual(update, { "system.possessionApproved": false });
});

test("two clients press Undo on one note: the step is given back once (#635)", async t => {
  const { AsyncLocalStorage } = await import("node:async_hooks");
  const { ResourceLockedError } = await import("../module/services/transactions.mjs");
  const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
  const kept = {
    confirm: systemDialog.confirm,
    fromUuid: globalThis.fromUuid,
    fromUuidSync: globalThis.fromUuidSync,
    ui: globalThis.ui,
    spycraft2: game.spycraft2,
    messages: game.messages,
    combats: game.combats
  };
  t.after(() => {
    globalThis.fromUuid = kept.fromUuid;
    globalThis.fromUuidSync = kept.fromUuidSync;
    globalThis.ui = kept.ui;
    systemDialog.confirm = kept.confirm;
    game.spycraft2 = kept.spycraft2;
    game.messages = kept.messages;
    game.combats = kept.combats;
  });
  game.combats = [];
  game.messages = { get: () => null };

  // The character and the note as the server holds them. Each client works on its own copy of both.
  const stored = makeActor({ vitality: { value: 12, max: 30 }, wounds: { value: 10, max: 10 } });
  const before = snapshot(stored);
  await stored.update({ "system.vitality.value": 7, "system.wounds.value": 9 });
  const entry = undoEntry(stored, before, snapshot(stored));
  // The character changed again after the step, so Undo asks before it goes on.
  await stored.update({ "system.wounds.value": 8 });
  const storedNote = { done: false };

  const clients = [],
    here = new AsyncLocalStorage();
  const join = async name => {
    // Its own copy of the module too: the "already running" guard is kept per client.
    const { applyUndo } = await import(`../module/apps/undo.mjs?client=${name}`);
    const actor = makeActor(structuredClone(stored.system)),
      writeHere = actor.update;
    // A change to the character reaches the server and every client.
    actor.update = async change => {
      await stored.update(change);
      for (const client of clients) await writeHere.call(client.actor, change);
    };
    const note = {
      id: "note635",
      // A player's note: the GC is offered it too.
      author: player,
      flags: { spycraft2: { undo: { label: "Rest", entries: [structuredClone(entry)], done: false } } },
      // The other client is not told yet that the note is done: the worst case for a check made on its own copy.
      async update(change) {
        storedNote.done = this.flags.spycraft2.undo.done = change["flags.spycraft2.undo.done"];
      }
    };
    const client = { actor, note, press: () => here.run(client, () => applyUndo(note)) };
    clients.push(client);
    return client;
  };
  globalThis.fromUuid = async () => here.getStore().actor;
  const player = { id: "p", isGM: false };
  globalThis.fromUuidSync = () => ({ testUserPermission: (user, level) => user === player && level === "OWNER" });

  const open = [],
    notices = [];
  let asked = 0;
  let lockedWhileAsked = false;
  systemDialog.confirm = () => {
    asked++;
    lockedWhileAsked ||= held;
    return new Promise(resolve => open.push(resolve));
  };
  globalThis.ui = { notifications: { warn: text => notices.push(text), info: () => null } };
  // The lock service as the server gives it: one holder for a character, and the note read again under the lock.
  let held = false;
  game.spycraft2 = {
    resourceLocks: {
      async run(actors, work, { messages = [] } = {}) {
        if (held) throw new ResourceLockedError("Guard: a resource transaction is in progress.");
        held = actors.length > 0;
        try {
          for (const actor of actors) actor.system = structuredClone(stored.system);
          for (const message of messages) message.flags.spycraft2.undo.done = storedNote.done;
          return await work();
        } finally {
          held = false;
        }
      }
    }
  };

  const playerClient = await join("player"),
    gc = await join("gc");
  const pause = () => new Promise(resolve => setTimeout(resolve, 5));
  const first = playerClient.press();
  await pause();
  const second = gc.press();
  await pause();
  // Both see "changed again", and no character is locked while they decide.
  assert.equal(asked, 2);
  assert.equal(lockedWhileAsked, false, "nothing waits on an open dialog");
  // Both confirm at once.
  open.shift()(true);
  open.shift()(true);
  assert.deepEqual(await first, ["Guard"]);
  const pools = () => [stored.system.vitality.value, stored.system.wounds.value];
  assert.deepEqual(pools(), [12, 9], "the step's 5 vitality and 1 wound come back once");
  assert.equal(await second, null, "the second Undo does nothing");
  assert.equal(notices.length, 1);
  assert.match(notices[0], /in progress/, "the second client is told the character is busy");

  // The issue's order: the GC confirms on a dialog opened before the player's Undo, on a note it still reads as not
  // undone. The note is read again under the lock.
  gc.note.flags.spycraft2.undo.done = false;
  const late = gc.press();
  await pause();
  open.shift()(true);
  assert.equal(await late, null);
  assert.deepEqual(pools(), [12, 9]);
  assert.equal(gc.note.flags.spycraft2.undo.done, true, "the note was read again under the lock");
  assert.equal(lockedWhileAsked, false);
});

test("a character that changes after Undo was confirmed stops it; nothing is asked under the lock (#635)", async t => {
  const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
  const kept = {
    confirm: systemDialog.confirm,
    fromUuid: globalThis.fromUuid,
    ui: globalThis.ui,
    spycraft2: game.spycraft2,
    messages: game.messages
  };
  t.after(() => {
    systemDialog.confirm = kept.confirm;
    globalThis.fromUuid = kept.fromUuid;
    globalThis.ui = kept.ui;
    game.spycraft2 = kept.spycraft2;
    game.messages = kept.messages;
  });
  const actor = makeActor({ vitality: { value: 12, max: 30 }, wounds: { value: 10, max: 10 } });
  const before = snapshot(actor);
  actor.system.vitality.value = 7;
  const entry = undoEntry(actor, before, snapshot(actor));
  globalThis.fromUuid = async () => actor;
  game.messages = { get: () => null };
  const notices = [];
  globalThis.ui = { notifications: { warn: text => notices.push(text), info: () => null } };
  let asked = 0,
    locked = false;
  systemDialog.confirm = async () => (asked++, assert.equal(locked, false), true);
  // Damage lands between the press and the lock.
  game.spycraft2 = {
    resourceLocks: {
      async run(_actors, work) {
        actor.system.vitality.value = 4;
        locked = true;
        try {
          return await work();
        } finally {
          locked = false;
        }
      }
    }
  };
  let marked = 0;
  const note = {
    id: "note635c",
    author: game.user,
    flags: { spycraft2: { undo: { label: "Rest", entries: [entry], done: false } } },
    async update() {
      marked += 1;
    }
  };
  assert.equal(await applyUndo(note), null, "not undone");
  assert.deepEqual([asked, marked, actor.system.vitality.value], [0, 0, 4]);
  assert.match(notices[0], /changed again just now/);
});

test("a busy character leaves the note as it was, to be undone later (#635)", async t => {
  const kept = { fromUuid: globalThis.fromUuid, ui: globalThis.ui, spycraft2: game.spycraft2, messages: game.messages };
  t.after(() => {
    globalThis.fromUuid = kept.fromUuid;
    globalThis.ui = kept.ui;
    game.spycraft2 = kept.spycraft2;
    game.messages = kept.messages;
  });
  const { ResourceLockedError } = await import("../module/services/transactions.mjs");
  const actor = makeActor({ vitality: { value: 12, max: 30 } });
  const before = snapshot(actor);
  actor.system.vitality.value = 7;
  // An item the step changed is locked through the character who carries it.
  const item = { uuid: "Actor.g.Item.i", name: "Medkit", documentName: "Item", parent: actor, isOwner: true };
  item.system = { uses: 1 };
  item.flags = {};
  item.update = makeActor({}).update;
  const itemBefore = snapshot(item);
  item.system.uses = 0;
  const entries = [undoEntry(actor, before, snapshot(actor)), undoEntry(item, itemBefore, snapshot(item))];
  globalThis.fromUuid = async uuid => (uuid === item.uuid ? item : actor);
  game.messages = { get: () => null };
  const notices = [];
  globalThis.ui = { notifications: { warn: text => notices.push(text), info: () => null } };
  let busy = true;
  const locked = [];
  game.spycraft2 = {
    resourceLocks: {
      async run(actors, work) {
        locked.push(actors.map(each => each.uuid));
        if (busy) throw new ResourceLockedError("Guard: a resource transaction is in progress.");
        return work();
      }
    }
  };
  let marked = 0;
  const note = {
    id: "note635b",
    author: game.user,
    flags: { spycraft2: { undo: { label: "First Aid", entries, done: false } } },
    async update(change) {
      marked += 1;
      this.flags.spycraft2.undo.done = change["flags.spycraft2.undo.done"];
    }
  };
  assert.equal(await applyUndo(note), null, "not undone");
  assert.deepEqual([actor.system.vitality.value, item.system.uses, marked], [7, 0, 0]);
  assert.equal(notices.length, 1);
  busy = false;
  assert.deepEqual(await applyUndo(note), ["Guard", "Medkit"]);
  assert.deepEqual([actor.system.vitality.value, item.system.uses, marked], [12, 1, 1]);
  assert.deepEqual(locked, [["Actor.g"], ["Actor.g"]], "one lock, on the character");
});
