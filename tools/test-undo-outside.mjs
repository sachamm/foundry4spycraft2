/**
 * Undo and changes other people make while a step is still running (#725). Writes go through a small stand-in for
 * Foundry's update hooks: the change lands first, then every listener is told who made it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const listeners = new Map();
globalThis.Hooks = {
  on: (name, run) => void listeners.set(name, [...(listeners.get(name) ?? []), run]),
  once: () => null,
  off: () => null
};
const fire = (name, ...args) => (listeners.get(name) ?? []).forEach(run => run(...args));

globalThis.foundry = { utils: { escapeHTML, randomID: () => "id" } };
const users = new Map(
  [
    { id: "me", isGM: false },
    { id: "gm", isGM: true },
    { id: "friend", isGM: false }
  ].map(user => [user.id, user])
);
globalThis.game = {
  combats: [],
  user: users.get("me"),
  users,
  messages: { get: () => null },
  settings: { get: () => null, register: () => null },
  i18n: { localize: String }
};
globalThis.CONFIG = { queries: {} };

const { withUndo, applyUndo, installUndo } = await import("../module/apps/undo.mjs");
const { systemDialog } = await import("../module/apps/dialog-theme.mjs");
const { installGCRelay, handleRelay, registerRelay } = await import("../module/apps/gc-relay.mjs");
installUndo();
installGCRelay();

/** Write dotted paths onto a document, with Foundry's marks for removing (-=) and replacing (==) a key. */
function put(target, change) {
  for (const [path, value] of Object.entries(change)) {
    const keys = path.split("."),
      last = keys.pop();
    let holder = target;
    for (const key of keys) holder = holder[key] ??= {};
    if (last.startsWith("-=")) delete holder[last.slice(2)];
    else holder[last.replace(/^==/, "")] = structuredClone(value);
  }
}

/** A character or Item. `by(userId, options)` gives the writes that user makes to it. */
function makeDocument(system, { flags = {}, documentName = "Actor", id = "a" } = {}) {
  const doc = {
    documentName,
    id,
    uuid: `${documentName}.${id}`,
    name: "Guard",
    isOwner: true,
    system,
    flags: { spycraft2: flags },
    effects: [],
    toObject() {
      return structuredClone({ system: this.system, flags: this.flags });
    },
    by(userId, options = {}) {
      return {
        update: async change => {
          put(doc, change);
          fire(`update${documentName}`, doc, change, options, userId);
        },
        addEffect: async (_id, data = {}) => {
          const row = { _id, ...data };
          const effect = { id: _id, parent: doc, toObject: () => structuredClone(row), row };
          doc.effects.push(effect);
          fire("createActiveEffect", effect, options, userId);
        },
        changeEffect: async (_id, data) => {
          const effect = doc.effects.get(_id);
          Object.assign(effect.row, data);
          fire("updateActiveEffect", effect, data, options, userId);
        },
        removeEffect: async _id => {
          const effect = doc.effects.get(_id);
          doc.effects.splice(doc.effects.indexOf(effect), 1);
          fire("deleteActiveEffect", effect, options, userId);
        }
      };
    },
    update: change => doc.by("me").update(change),
    async deleteEmbeddedDocuments(_type, ids) {
      for (const effectId of ids) await doc.by("me").removeEffect(effectId);
    },
    async createEmbeddedDocuments(_type, rows) {
      for (const { _id, ...data } of rows) await doc.by("me").addEffect(_id, data);
    }
  };
  doc.effects.get = effectId => doc.effects.find(effect => effect.id === effectId);
  return doc;
}

/** Put a character in a fight; its combatant is written the same way. */
function joinFight(actor, flags = {}) {
  const combatant = {
    id: "c1",
    name: "Guard",
    actor,
    parent: { id: "fight" },
    defeated: false,
    initiative: 10,
    testUserPermission: () => true,
    flags: { spycraft2: flags },
    by: (userId, options = {}) => ({
      update: async change => {
        put(combatant, change);
        fire("updateCombatant", combatant, change, options, userId);
      }
    }),
    update: change => combatant.by("me").update(change)
  };
  const fight = { id: "fight", combatants: Object.assign([combatant], { get: () => combatant }) };
  game.combats = Object.assign([fight], { get: () => fight });
  return combatant;
}

/** Run `work` as a step, then press Undo on its note. Returns the note's record, the warnings and the questions. */
async function stepThenUndo(doc, work, { between = null } = {}) {
  const posted = [],
    asked = [],
    warnings = [];
  globalThis.ChatMessage = { create: async data => void posted.push(data), getWhisperRecipients: () => [] };
  globalThis.fromUuid = async () => doc;
  globalThis.fromUuidSync = () => ({ testUserPermission: () => true });
  globalThis.ui = { notifications: { warn: text => warnings.push(text), info: () => null } };
  systemDialog.confirm = async options => (asked.push(options), true);
  await withUndo([doc], "Step", work);
  await between?.();
  if (posted.length)
    await applyUndo({ id: `note-${Math.random()}`, author: game.user, flags: posted[0].flags, async update() {} });
  return { record: posted[0]?.flags.spycraft2.undo ?? null, warnings, asked };
}

test.beforeEach(() => {
  game.combats = [];
  game.user = users.get("me");
});

test("Undo leaves a change another user made while the step waited on a dialog", async () => {
  const actor = makeDocument({ notes: "old", wealth: 3, tags: ["a"] });
  let answer;
  const dialog = new Promise(resolve => (answer = resolve));
  const { asked, warnings } = await stepThenUndo(actor, async () => {
    setTimeout(async () => {
      await actor.by("gm").update({ "system.notes": "the GC's", "system.tags": ["a", "b"] });
      answer();
    });
    await dialog;
    await actor.update({ "system.wealth": 1 });
  });
  assert.deepEqual(actor.system, { notes: "the GC's", wealth: 3, tags: ["a", "b"] });
  assert.deepEqual([asked, warnings], [[], []], "nothing overlapped, so there is nothing to say");
});

test("a step nobody else wrote through leaves no note for an outside change alone", async () => {
  const actor = makeDocument({ wealth: 3 });
  const { record } = await stepThenUndo(actor, () => actor.by("gm").update({ "system.wealth": 9 }));
  assert.equal(record, null);
  assert.equal(actor.system.wealth, 9);
});

test("a value written by both is put back to the other user's, or left out with a warning when theirs came last", async () => {
  const first = makeDocument({ wealth: 3 });
  const under = await stepThenUndo(first, async () => {
    await first.by("gm").update({ "system.wealth": 9 });
    await first.update({ "system.wealth": 1 });
  });
  assert.equal(first.system.wealth, 9);
  assert.deepEqual(under.warnings, []);

  const last = makeDocument({ wealth: 3, notes: "old" });
  const over = await stepThenUndo(last, async () => {
    await last.update({ "system.wealth": 1, "system.notes": "step" });
    await last.by("gm").update({ "system.wealth": 9 });
  });
  assert.deepEqual(last.system, { wealth: 9, notes: "old" });
  assert.equal(over.warnings.length, 1);
  assert.match(over.warnings[0], /Guard/);

  // Even when nothing of the step is left to put back, its note is there and says why.
  const all = makeDocument({ wealth: 3 });
  const none = await stepThenUndo(all, async () => {
    await all.update({ "system.wealth": 1 });
    await all.by("gm").update({ "system.wealth": 9 });
  });
  assert.equal(all.system.wealth, 9);
  assert.equal(none.warnings.length, 1);
});

test("vitality and wounds keep the other user's points and give back only the step's", async () => {
  for (const order of ["before", "after"]) {
    const actor = makeDocument({ vitality: { value: 15, max: 20 }, wounds: { value: 10, max: 10 } });
    const heal = () => actor.by("gm").update({ "system.vitality.value": actor.system.vitality.value + 3 });
    const { warnings } = await stepThenUndo(actor, async () => {
      if (order === "before") await heal();
      await actor.update({ "system.vitality.value": actor.system.vitality.value - 5 });
      if (order === "after") await heal();
    });
    assert.equal(actor.system.vitality.value, 18, order);
    assert.deepEqual(warnings, []);
  }
  // Never past the maximum: the points healed meanwhile cannot stack on the ones given back.
  const full = makeDocument({ vitality: { value: 20, max: 20 } });
  await stepThenUndo(full, async () => {
    await full.update({ "system.vitality.value": 15 });
    await full.by("gm").update({ "system.vitality.value": 18 });
  });
  assert.equal(full.system.vitality.value, 20);
});

test("action dice another user gave or charged during the step stay, and so do rolls charged since (#634)", async () => {
  const paid = actor => [actor.system.actionDice.value, actor.flags.spycraft2.rollDicePaid];
  const actor = makeDocument({ actionDice: { value: 3 } }, { flags: { rollDicePaid: 1 } });
  await stepThenUndo(
    actor,
    async () => {
      await actor.update({ "system.actionDice.value": 1, "flags.spycraft2.rollDicePaid": 2 });
      await actor.by("gm").update({ "system.actionDice.value": 5, "flags.spycraft2.rollDicePaid": 2 });
    },
    // A later spend moves the balance again: Undo still counts from where it stands.
    { between: () => actor.update({ "system.actionDice.value": 4 }) }
  );
  assert.deepEqual(paid(actor), [6, 1]);
});

test("a record the step made and another user edited is kept whole; one they added beside it stays alone", async () => {
  const actor = makeDocument({ log: {} });
  const { warnings } = await stepThenUndo(actor, async () => {
    await actor.update({ "system.log.one": { state: "open", count: 1 }, "system.log.two": { state: "open" } });
    await actor.by("gm").update({ "system.log.one.state": "closed", "system.log.three": { state: "open" } });
  });
  assert.deepEqual(actor.system.log, { one: { state: "closed", count: 1 }, three: { state: "open" } });
  assert.equal(warnings.length, 1);
});

test("a record filled, emptied or removed from outside never leaves a value and its parts side by side", async () => {
  const filled = makeDocument({ log: {}, wealth: 1 });
  await stepThenUndo(filled, async () => {
    await filled.by("gm").update({ "system.log.theirs": 1 });
    await filled.update({ "system.log.mine": 2, "system.wealth": 0 });
  });
  assert.deepEqual(filled.system, { log: { theirs: 1 }, wealth: 1 });

  const emptied = makeDocument({ log: { a: 1, b: 2 } });
  await stepThenUndo(emptied, async () => {
    await emptied.update({ "system.log.-=a": null });
    await emptied.by("gm").update({ "system.log.-=b": null });
  });
  assert.deepEqual(emptied.system, { log: { a: 1 } });

  const nulled = makeDocument({ log: null });
  await stepThenUndo(nulled, async () => {
    await nulled.update({ "system.==log": { a: 1 } });
    await nulled.by("gm").update({ "system.log.b": 2 });
  });
  // The record is the step's, so it stays whole with their part in it.
  assert.deepEqual(nulled.system, { log: { a: 1, b: 2 } });
});

test("Items keep outside changes too", async () => {
  const item = makeDocument({ uses: 3, notes: "old" }, { documentName: "Item", id: "i" });
  await stepThenUndo(item, async () => {
    await item.update({ "system.uses": 2 });
    await item.by("friend").update({ "system.notes": "theirs" });
  });
  assert.deepEqual(item.system, { uses: 3, notes: "theirs" });
});

test("Active Effects another user added or removed during the step stay that way", async () => {
  const actor = makeDocument({});
  await actor.update({});
  for (const id of ["theirs-gone", "mine-gone"]) await actor.by("me").addEffect(id, { label: id });
  await stepThenUndo(actor, async () => {
    await actor.by("me").addEffect("mine-new");
    await actor.by("gm").addEffect("theirs-new");
    await actor.by("gm").removeEffect("theirs-gone");
    await actor.by("gm").changeEffect("mine-gone", { label: "renamed" });
    await actor.by("me").removeEffect("mine-gone");
  });
  assert.deepEqual(actor.effects.map(effect => effect.id).sort(), ["mine-gone", "theirs-new"]);
  assert.equal(actor.effects.get("mine-gone").row.label, "renamed", "it comes back as it was when the step took it");
});

test("combatant fields another user changed during the step stay", async () => {
  const actor = makeDocument({});
  const combatant = joinFight(actor, { actions: { half: 2 } });
  const { warnings } = await stepThenUndo(actor, async () => {
    await combatant.update({ "flags.spycraft2.actions": { half: 1 }, initiative: 12 });
    await combatant.by("gm").update({ defeated: true, initiative: 4 });
  });
  assert.deepEqual(
    [combatant.defeated, combatant.initiative, combatant.flags.spycraft2.actions],
    [true, 4, { half: 2 }]
  );
  assert.equal(warnings.length, 1, "the Count was written by both");
});

test("an unlinked token's character keeps a change made to the character it is a copy of", async () => {
  const actor = Object.assign(makeDocument({ wealth: 3, notes: "old" }), {
    isToken: true,
    uuid: "Scene.s.Token.t.Actor.a"
  });
  await stepThenUndo(actor, async () => {
    await actor.update({ "system.wealth": 1 });
    // Foundry refreshes the copy, then announces the original.
    actor.system.notes = "the GC's";
    fire("updateActor", { documentName: "Actor", id: "a", uuid: "Actor.a" }, {}, {}, "gm");
  });
  assert.deepEqual(actor.system, { wealth: 3, notes: "the GC's" });
});

test("what the GC's side writes for the step's player is the step's; what the GC does meanwhile is not", async () => {
  // Both ends of the relay in one place: the GC's side marks its writes, and the mark travels with them.
  const actor = makeDocument({ wealth: 3, notes: "old" }),
    combatant = joinFight(actor);
  const onPlayersSide = async arrive => {
    const here = game.user;
    game.user = users.get("me");
    await arrive();
    game.user = here;
  };
  const write = async (kind, doc, change) => {
    const options = {};
    fire(`preUpdate${kind}`, doc, change, options, "gm");
    await onPlayersSide(() => doc.by("gm", options).update(change));
  };
  registerRelay("testWrite", {
    run: async () => {
      await write("Actor", actor, { "system.wealth": 1 });
      await write("Combatant", combatant, { defeated: true });
      const options = {};
      fire("preCreateActiveEffect", {}, {}, options, "gm");
      await onPlayersSide(() => actor.by("gm", options).addEffect("relayed"));
      return true;
    }
  });
  const relay = userId => async () => {
    game.user = users.get("gm");
    const answer = await handleRelay({ action: "testWrite", data: {}, userId }, { user: users.get(userId) });
    game.user = users.get("me");
    assert.deepEqual(answer, { value: true });
  };
  await stepThenUndo(actor, async () => {
    await write("Actor", actor, { "system.notes": "the GC's" });
    await relay("me")();
    await write("Actor", actor, { "system.tags": ["later"] });
  });
  assert.deepEqual(actor.system, { wealth: 3, notes: "the GC's", tags: ["later"] });
  assert.equal(combatant.defeated, false);
  assert.equal(actor.effects.length, 0);

  // The same writes made for another player belong to that player's step.
  const { record } = await stepThenUndo(actor, relay("friend"));
  assert.equal(record, null);
  assert.equal(actor.system.wealth, 1);
});

test("only a GC's writes can be made on a player's behalf", async () => {
  const { FOR_USERS } = await import("../module/writers.mjs");
  const actor = makeDocument({ wealth: 3 });
  const { record } = await stepThenUndo(actor, () =>
    actor.by("friend", { [FOR_USERS]: ["me"] }).update({ "system.wealth": 1 })
  );
  assert.equal(record, null);
});

test("a record that loses its last earlier part from outside goes back to empty, not away", async () => {
  for (const log of [{ b: 2 }, {}]) {
    const actor = makeDocument({ log, wealth: 1 });
    const { warnings } = await stepThenUndo(actor, async () => {
      await actor.update({ "system.log.a": 1 });
      if (!("b" in log)) await actor.by("gm").update({ "system.log.b": 2 });
      await actor.by("gm").update({ "system.log.-=b": null });
    });
    assert.deepEqual(actor.system, { log: {}, wealth: 1 });
    assert.deepEqual(warnings, []);
  }
});

test("a part added from outside to a record the step made keeps that record whole", async () => {
  const actor = makeDocument({ log: {} });
  const { warnings } = await stepThenUndo(actor, async () => {
    await actor.update({ "system.log.one": { state: "open", count: 1 } });
    await actor.by("gm").update({ "system.log.one.note": "checked" });
  });
  assert.deepEqual(actor.system.log, { one: { state: "open", count: 1, note: "checked" } });
  assert.equal(warnings.length, 1);
});

test("separate parts of one record are no overlap; replacing the record is", async () => {
  const actor = makeDocument({ log: { a: 1 } });
  const apart = await stepThenUndo(actor, async () => {
    await actor.update({ "system.log.-=a": null });
    await actor.by("gm").update({ "system.log.b": 2 });
  });
  assert.deepEqual(actor.system.log, { a: 1, b: 2 });
  assert.deepEqual(apart.warnings, []);

  const replaced = await stepThenUndo(actor, async () => {
    await actor.update({ "system.log.-=a": null });
    await actor.by("gm").update({ "system.==log": null });
  });
  assert.equal(actor.system.log, null);
  assert.equal(replaced.warnings.length, 1);
});

test("an Active Effect the step made stays once another user has edited it", async () => {
  const actor = makeDocument({});
  const { warnings } = await stepThenUndo(actor, async () => {
    await actor.by("me").addEffect("edited", { label: "step" });
    await actor.by("me").addEffect("plain", { label: "step" });
    await actor.by("gm").changeEffect("edited", { label: "theirs" });
  });
  assert.deepEqual(
    actor.effects.map(effect => effect.row),
    [{ _id: "edited", label: "theirs" }]
  );
  assert.equal(warnings.length, 1);
});

test("what a GC's client writes for a player is no part of a step the GC has open", async () => {
  const { FOR_USERS } = await import("../module/writers.mjs");
  game.user = users.get("gm");
  const actor = makeDocument({ wealth: 3, notes: "old" });
  await stepThenUndo(actor, async () => {
    await actor.by("gm", { [FOR_USERS]: ["me"] }).update({ "system.wealth": 1 });
    await actor.by("gm").update({ "system.notes": "step" });
  });
  assert.deepEqual(actor.system, { wealth: 1, notes: "old" });
});

test("a record taken out from outside takes only itself; one the step made is not left behind empty", async () => {
  const nested = makeDocument({ log: { x: { b: 1 } } });
  await stepThenUndo(nested, async () => {
    await nested.update({ "system.log.a": 1 });
    await nested.by("gm").update({ "system.log.-=x": null });
  });
  assert.deepEqual(nested.system, { log: {} });

  const made = makeDocument({ wealth: 1 });
  await stepThenUndo(made, async () => {
    await made.update({ "system.log": { a: 1, b: 2 } });
    await made.by("gm").update({ "system.log.-=b": null });
  });
  assert.equal(made.system.wealth, 1);
  assert.notDeepEqual(made.system.log, {}, "never an empty shell");
});

test("a record another user removes whole stays removed, with the parts the step had taken out of it", async () => {
  for (const [log, mine, theirs, left] of [
    [{ a: 1 }, "system.log.-=a", "system.-=log", { wealth: 3 }],
    [{ a: 1, b: 2 }, "system.log.-=a", "system.-=log", { wealth: 3 }],
    [{ a: { x: 1 } }, "system.log.a.-=x", "system.log.-=a", { log: {}, wealth: 3 }]
  ]) {
    const actor = makeDocument({ log, wealth: 3 });
    const { warnings } = await stepThenUndo(actor, async () => {
      await actor.update({ [mine]: null, "system.wealth": 1 });
      await actor.by("gm").update({ [theirs]: null });
    });
    assert.deepEqual(actor.system, left);
    assert.equal(warnings.length, 1);
  }
});

test("vitality above its maximum before the step is given back in full", async () => {
  const actor = makeDocument({ vitality: { value: 25, max: 20 } });
  await stepThenUndo(actor, async () => {
    await actor.update({ "system.vitality.value": 15 });
    await actor.by("gm").update({ "system.vitality.value": 18 });
  });
  assert.equal(actor.system.vitality.value, 25);
});

test("in any order, an Undo without a warning leaves exactly what the other user's changes alone would have", async () => {
  // A fixed sequence of random numbers, so a failure repeats.
  let seed = 725;
  const pick = list => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return list[(seed >> 8) % list.length];
  };
  const paths = ["a", "b", "r.x", "r.y", "r.s.p", "r.s.q", "t.x", "t.y"],
    records = ["r", "r.s", "t"];
  let quiet = 0;
  for (let round = 0; round < 3000; round++) {
    const start = pick([
      { a: 1, r: { x: 1, s: { p: 1, q: 1 } } },
      { a: 1, b: 1, r: {}, t: { x: 1 } },
      { r: { s: { p: 1 } }, t: null },
      { b: 1 }
    ]);
    const writes = Array.from({ length: pick([2, 3, 4, 5]) }, (_, index) => {
      const path = pick([...paths, ...paths, ...records]),
        cut = path.lastIndexOf(".") + 1,
        removal = `system.${path.slice(0, cut)}-=${path.slice(cut)}`;
      const change =
        records.includes(path) || pick([0, 1, 2]) === 0 ? { [removal]: null } : { [`system.${path}`]: index + 2 };
      return { by: pick(["me", "gm"]), change };
    });
    const actor = makeDocument({ level: 1, ...structuredClone(start) }),
      alone = makeDocument({ level: 1, ...structuredClone(start) });
    // Removing what is not there changes nothing, and Foundry sends no such change out.
    const lands = (doc, change) => {
      const keys = Object.keys(change)[0].split("."),
        last = keys.pop();
      return (
        !last.startsWith("-=") || Object.hasOwn(keys.reduce((value, key) => value?.[key], doc) ?? {}, last.slice(2))
      );
    };
    const theirs = [],
      done = [];
    const { warnings } = await stepThenUndo(actor, async () => {
      for (const { by, change } of writes) {
        if (!lands(actor, change)) continue;
        if (by === "gm") theirs.push(change);
        done.push({ by, change });
        await actor.by(by).update(change);
      }
    });
    for (const change of theirs) if (lands(alone, change)) await alone.by("gm").update(change);
    // With or without a warning: where the other user wrote last, their value is there.
    const spot = change => Object.keys(change)[0].replace("-=", "");
    const last = done.at(-1);
    if (last?.by === "gm") {
      const at = doc =>
        spot(last.change)
          .split(".")
          .reduce((value, key) => value?.[key], doc);
      assert.deepEqual(at(actor), at(alone), JSON.stringify({ round, start, writes }));
    }
    if (warnings.length) continue;
    quiet += 1;
    assert.deepEqual(actor.system, alone.system, JSON.stringify({ round, start, writes }));
  }
  assert.ok(quiet > 1000, `${quiet} rounds had nothing to warn about`);
});

test("a record that was empty, filled by the step and then removed by another user stays removed", async () => {
  const actor = makeDocument({ log: {}, wealth: 3 });
  await stepThenUndo(actor, async () => {
    await actor.update({ "system.log.a": 1, "system.wealth": 1 });
    await actor.by("gm").update({ "system.-=log": null });
  });
  assert.deepEqual(actor.system, { wealth: 3 });
});

test("vitality and an NPC's wounds are never given back below zero; an agent's wounds can be", async () => {
  for (const [type, pool, left] of [
    ["agent", "vitality", 0],
    ["npc", "wounds", 0],
    ["agent", "wounds", -7]
  ])
    for (const during of [true, false]) {
      const actor = Object.assign(makeDocument({ [pool]: { value: 5, max: 20 } }), { type });
      const hurt = () => actor.by("gm").update({ [`system.${pool}.value`]: 3 });
      await stepThenUndo(
        actor,
        async () => {
          await actor.update({ [`system.${pool}.value`]: 15 });
          if (during) await hurt();
        },
        { between: during ? null : hurt }
      );
      assert.equal(actor.system[pool].value, left, `${type} ${pool}`);
    }
});

test("a step a player's request began on the GC's client leaves its note, beside one the GC has open", async () => {
  const actor = makeDocument({ wealth: 3, notes: "old" });
  const posted = [];
  const asGC = async change => {
    const options = {};
    fire("preUpdateActor", actor, change, options, "gm");
    await actor.by("gm", options).update(change);
  };
  registerRelay("testStep", {
    run: async () => {
      await withUndo([actor], "Relayed step", () => asGC({ "system.wealth": 1 }));
      return true;
    }
  });
  game.user = users.get("gm");
  globalThis.ChatMessage = { create: async data => void posted.push(data), getWhisperRecipients: () => [] };
  await withUndo([actor], "The GC's step", async () => {
    await handleRelay({ action: "testStep", data: {}, userId: "me" }, { user: users.get("me") });
    await asGC({ "system.notes": "step" });
  });
  assert.deepEqual(
    posted.map(({ flags }) => [flags.spycraft2.undo.label, flags.spycraft2.undo.entries[0].restore]),
    [
      ["Relayed step", [["system.wealth", 3]]],
      ["The GC's step", [["system.notes", "old"]]]
    ]
  );
});

test("dice the step gave and another user already spent are owed, not forgiven or stored below zero (#634)", async () => {
  const actor = makeDocument({ actionDice: { value: 1 } }, { flags: { rollDicePaid: 0 } });
  await stepThenUndo(actor, async () => {
    await actor.update({ "system.actionDice.value": 3 });
    await actor.by("gm").update({ "system.actionDice.value": 1 });
  });
  // One die to start with, two spent, and the two that were given taken back: one is owed.
  assert.deepEqual([actor.system.actionDice.value, actor.flags.spycraft2.rollDicePaid], [0, -1]);
});

test("a new record from another user takes no parts from one the step had replaced", async () => {
  const actor = makeDocument({ log: { a: 1 }, wealth: 3 });
  const { warnings } = await stepThenUndo(actor, async () => {
    await actor.update({ "system.==log": null, "system.wealth": 1 });
    await actor.by("gm").update({ "system.==log": { b: 2 } });
  });
  assert.deepEqual(actor.system, { log: { b: 2 }, wealth: 3 });
  assert.equal(warnings.length, 1);
});

test("a record the step put where there was none (null) stays whole once another user has edited it (#741)", async () => {
  const actor = makeDocument({ boost: null, wealth: 3 });
  const { warnings } = await stepThenUndo(actor, async () => {
    await actor.update({ "system.boost": { rounds: 3, id: "step" }, "system.wealth": 1 });
    await actor.by("gm").update({ "system.boost.rounds": 9, "system.boost.note": "the GC" });
  });
  assert.deepEqual(actor.system, { boost: { rounds: 9, id: "step", note: "the GC" }, wealth: 3 });
  assert.equal(warnings.length, 1);

  const added = makeDocument({ boost: null, wealth: 3 });
  const over = await stepThenUndo(added, async () => {
    await added.update({ "system.boost": { rounds: 3 }, "system.wealth": 1 });
    await added.by("gm").update({ "system.boost.note": "the GC" });
  });
  assert.deepEqual(added.system, { boost: { rounds: 3, note: "the GC" }, wealth: 3 });
  assert.equal(over.warnings.length, 1);
});

test("a record another user puts where there was none, untouched by the step, is no overlap (#741)", async () => {
  const actor = makeDocument({ boost: null, wealth: 3 });
  const { warnings } = await stepThenUndo(actor, async () => {
    await actor.update({ "system.wealth": 1 });
    await actor.by("gm").update({ "system.boost": { rounds: 9 } });
  });
  assert.deepEqual(actor.system, { boost: { rounds: 9 }, wealth: 3 });
  assert.deepEqual(warnings, []);
});
