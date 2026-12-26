/**
 * Chat cards are drawn again only where a chat log already shows them, and only when what they read has changed
 * (#656, #657). Foundry's `ui.chat.updateMessage` posts a message its log has not drawn, so an unguarded redraw of an
 * older card puts it back in the log out of order.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const handlers = new Map();
const listen = (name, fn) => {
  handlers.set(name, [...(handlers.get(name) ?? []), fn]);
  return handlers.get(name).length;
};
globalThis.Hooks = {
  on: listen,
  once: listen,
  call: () => true,
  callAll(name, ...args) {
    for (const fn of handlers.get(name) ?? []) fn(...args);
  }
};
const fire = (name, ...args) => globalThis.Hooks.callAll(name, ...args);
const settled = async () => {
  for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve));
};

const { countContextFor } = await import("../module/documents/actor/count-shifts.mjs");
const { shiftCount, flushPendingCountShifts, countRequest } = await import("../module/apps/dueling.mjs");

/** A chat log that shows the given messages, as `ui.chat` or its pop-out. */
function chatLog(drawn = []) {
  const log = {
    rendered: true,
    drawn: new Set(drawn),
    redrawn: [],
    element: {
      querySelector(selector) {
        const id = /^\.message\[data-message-id="([^"]+)"\]$/.exec(selector)?.[1];
        return log.drawn.has(id) ? { dataset: { messageId: id } } : null;
      }
    },
    updateMessage(message) {
      log.redrawn.push(message.id);
      return Promise.resolve();
    }
  };
  return log;
}
function set(object, path, value) {
  const keys = path.split(".");
  for (const key of keys.slice(0, -1)) object = object[key] ??= {};
  if (keys.at(-1).startsWith("-=")) delete object[keys.at(-1).slice(2)];
  else object[keys.at(-1)] = structuredClone(value);
}
/** As Foundry's collections do, this one gives its documents when it is walked, not its entries. */
class Documents extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
}
let serial = 0;
/** One player's character in a started fight, with one attack card of theirs in the world's messages. */
function world() {
  const player = { id: "player", name: "Player", isGM: false },
    gc = { id: "gc", isGM: true };
  globalThis.foundry = { utils: { randomID: () => `id${++serial}`, escapeHTML } };
  globalThis.CONFIG = { statusEffects: [] };
  const actor = {
    uuid: "Actor.pc",
    name: "Redraw test",
    isOwner: true,
    flags: {},
    effects: [],
    statuses: new Set(),
    testUserPermission: user => user.id === player.id,
    async update(patch) {
      for (const [key, value] of Object.entries(patch)) set(this, key, value);
    }
  };
  const combat = { id: "combat", uuid: "Combat.combat", started: true, round: 1, combatants: [] };
  const combatant = {
    id: "pc",
    uuid: "Combat.combat.Combatant.pc",
    actor,
    parent: combat,
    isOwner: true,
    initiative: 20,
    flags: {},
    async update(patch) {
      for (const [key, value] of Object.entries(patch)) set(this, key, value);
    }
  };
  combat.combatants.push(combatant);
  const users = new Map([
    [player.id, player],
    [gc.id, gc]
  ]);
  users.activeGM = null;
  const messages = new Documents();
  globalThis.game = {
    user: player,
    users,
    messages,
    actors: [actor],
    combats: [combat],
    settings: { get: () => false }
  };
  const card = (id, { logged = true, flags = {} } = {}) => {
    const message = {
      id,
      uuid: `ChatMessage.${id}`,
      logged,
      author: player,
      flags: { spycraft2: { actorUuid: actor.uuid, countContext: countContextFor(actor), ...flags } },
      async update(patch) {
        for (const [key, value] of Object.entries(patch)) set(this, key, value);
      }
    };
    messages.set(id, message);
    return message;
  };
  globalThis.fromUuid = async uuid => (uuid === actor.uuid ? actor : null);
  globalThis.ChatMessage = {
    getSpeaker: () => ({}),
    getWhisperRecipients: () => [],
    create: async data => ({ ...data, async update() {} })
  };
  const log = chatLog();
  globalThis.ui = { chat: log, notifications: { info() {}, warn() {} } };
  return {
    actor,
    combat,
    combatant,
    card,
    log,
    stored: () => actor.flags.spycraft2?.pendingCountShifts ?? {},
    join() {
      game.user = gc;
      users.activeGM = gc;
    }
  };
}
const requestKey = (message, flag) => `${message.flags.spycraft2.countContext.triggerId}-${flag}`;
const storedRequest = (message, actor, flag, state, extra = {}) => ({
  state,
  userId: "player",
  context: { ...message.flags.spycraft2.countContext },
  data: { messageId: message.id, actorUuid: actor.uuid, amount: 1, flag, label: "Aim" },
  ...extra
});

test("a card is drawn again only in a chat log that already shows it", async () => {
  const { redrawDrawnCard } = await import("../module/chat-redraw.mjs");
  const main = chatLog(["shown", "both"]),
    popout = chatLog(["both", "popout-only"]);
  globalThis.ui = { chat: main };
  const card = (id, logged = true) => ({ id, logged });

  redrawDrawnCard(card("undrawn", false));
  redrawDrawnCard(card("shown", false));
  assert.deepEqual(main.redrawn, [], "a message no log has drawn is left alone");

  redrawDrawnCard(card("shown"));
  assert.deepEqual(main.redrawn, ["shown"]);

  // The mark is shared with the pop-out: a card only the pop-out has drawn is not posted to the main log.
  main.popout = popout;
  redrawDrawnCard(card("popout-only"));
  assert.deepEqual(main.redrawn, ["shown"]);
  assert.deepEqual(popout.redrawn, ["popout-only"]);

  // The main log passes its redraw on to an open pop-out, which would post a card it has not drawn.
  redrawDrawnCard(card("shown"));
  assert.deepEqual(main.redrawn, ["shown"]);
  redrawDrawnCard(card("both"));
  assert.deepEqual(main.redrawn, ["shown", "both"]);
  assert.deepEqual(popout.redrawn, ["popout-only"], "the main log's own redraw reaches the pop-out");

  popout.rendered = false;
  redrawDrawnCard(card("shown"));
  assert.deepEqual(main.redrawn, ["shown", "both", "shown"], "a closed pop-out is not asked");

  main.updateMessage = () => {
    throw Error("render failed");
  };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.doesNotThrow(() => redrawDrawnCard(card("shown")));
    main.updateMessage = () => Promise.reject(Error("render failed"));
    await redrawDrawnCard(card("shown"));
  } finally {
    console.warn = warn;
  }
  delete globalThis.ui;
  assert.doesNotThrow(() => redrawDrawnCard(card("shown")));
});

test("a delivered Count request is removed from the character, and later changes redraw none of their cards", async () => {
  const { actor, card, log, stored, join, combatant } = world();
  const aim = card("aim", { flags: { aimReceipt: true } });
  log.drawn.add(aim.id);
  await shiftCount(aim, actor, 1, "aimCount", "Aim");
  assert.equal(stored()[requestKey(aim, "aimCount")].state, "waiting");
  join();
  await flushPendingCountShifts(actor);
  assert.equal(combatant.flags.spycraft2.fluid.modifiers.length, 1, "the request was recorded");
  assert.deepEqual(stored(), {}, "the recorded request is no longer stored");
  assert.equal(countRequest(aim, actor, "aimCount"), undefined);

  log.redrawn.length = 0;
  fire("updateActor", actor, { system: { vitality: { value: 3 } } });
  fire("updateActor", actor, { flags: { spycraft2: { actionDice: { spent: 1 } } } });
  await settled();
  assert.deepEqual(log.redrawn, [], "an unrelated change to the character redraws no card");
});

test("a character's stored Count requests redraw their cards only when a request changes, and only drawn cards", async () => {
  const { actor, card, log, join } = world();
  join();
  const shown = card("shown"),
    old = card("old", { logged: false }),
    other = card("other");
  log.drawn.add(shown.id).add(other.id);
  // Requests still being read by their cards: declined and expired in the trigger's own round.
  actor.flags.spycraft2 = {
    pendingCountShifts: {
      [requestKey(shown, "duelingSupremacy")]: storedRequest(shown, actor, "duelingSupremacy", "declined"),
      [requestKey(old, "duelingSupremacy")]: storedRequest(old, actor, "duelingSupremacy", "declined")
    }
  };
  fire("updateActor", actor, { system: { wounds: { value: 9 } } });
  await settled();
  assert.deepEqual(log.redrawn, [], "a change that is not a Count request redraws nothing");

  fire("updateActor", actor, {
    flags: {
      spycraft2: {
        pendingCountShifts: {
          [requestKey(shown, "duelingSupremacy")]: { state: "declined" },
          [requestKey(old, "duelingSupremacy")]: { state: "declined" }
        }
      }
    }
  });
  await settled();
  assert.deepEqual(log.redrawn, ["shown"], "only the changed request's card, and only where it is drawn");

  // A removed request arrives under its own key, or under the older "-=" mark.
  log.redrawn.length = 0;
  fire("updateActor", actor, {
    flags: { spycraft2: { pendingCountShifts: { [`-=${requestKey(shown, "duelingSupremacy")}`]: null } } }
  });
  // The Count claim on the character decides what the GC's review control says.
  fire("updateActor", actor, {
    flags: { spycraft2: { countShifts: { [requestKey(other, "duelingSupremacy")]: { state: "undone" } } } }
  });
  await settled();
  assert.deepEqual(log.redrawn, ["shown", "other"]);
});

test("settled Count requests already stored on a character are cleared once nothing reads them", async () => {
  const { actor, combat, combatant, card, stored, join } = world();
  const recorded = card("recorded"),
    review = card("review"),
    declined = card("declined"),
    expired = card("expired"),
    waiting = card("waiting", { flags: { aimReceipt: true } });
  const gone = { id: "gone", flags: { spycraft2: { countContext: { ...countContextFor(actor) } } } };
  const key = message => requestKey(message, "duelingSupremacy");
  const before = {
    [key(recorded)]: storedRequest(recorded, actor, "duelingSupremacy", "recorded", { reason: "" }),
    [key(review)]: storedRequest(review, actor, "duelingSupremacy", "review", { reason: "Undelivered" }),
    [key(declined)]: storedRequest(declined, actor, "duelingSupremacy", "declined", { reason: "No answer" }),
    [key(expired)]: storedRequest(expired, actor, "duelingSupremacy", "expired", { reason: "Changed" }),
    [key(gone)]: storedRequest(gone, actor, "duelingSupremacy", "expired", { reason: "Changed" }),
    [requestKey(waiting, "aimCount")]: storedRequest(waiting, actor, "aimCount", "waiting")
  };
  actor.flags.spycraft2 = { pendingCountShifts: structuredClone(before) };

  // Only the lead GC delivers and clears them.
  await flushPendingCountShifts(actor);
  assert.deepEqual(stored(), before);

  join();
  await flushPendingCountShifts(actor);
  assert.equal(combatant.flags.spycraft2.fluid.modifiers.length, 1, "the waiting request is still delivered");
  assert.deepEqual(
    stored(),
    { [key(declined)]: before[key(declined)], [key(expired)]: before[key(expired)] },
    "what stays is read by its card for as long as its round lasts: a decline to try again, an expiry's reason"
  );

  // Once the round has moved on, each card states that itself and reads no stored request.
  combat.round += 1;
  let writes = 0;
  const update = actor.update;
  actor.update = function (patch) {
    writes += 1;
    return update.call(this, patch);
  };
  await flushPendingCountShifts(actor);
  assert.deepEqual(stored(), {});
  assert.equal(writes, 1, "one write clears them together");
  await flushPendingCountShifts(actor);
  assert.equal(writes, 1, "nothing left to clear writes nothing");
});

test("a combat update redraws the fight's cards only when its round changes, and only drawn cards", async () => {
  const { combat, card, log } = world();
  const shown = [card("a"), card("b")],
    old = card("old", { logged: false }),
    elsewhere = card("elsewhere");
  elsewhere.flags.spycraft2.countContext.combatUuid = "Combat.other";
  for (const message of [...shown, elsewhere]) log.drawn.add(message.id);
  assert.equal(old.flags.spycraft2.countContext.combatUuid, combat.uuid);

  fire("updateCombat", combat, { turn: 1 });
  fire("updateCombat", combat, { flags: { spycraft2: { strategy: { used: true } } } });
  await settled();
  assert.deepEqual(log.redrawn, [], "a turn or a flag write changes nothing these cards read");

  combat.round = 2;
  fire("updateCombat", combat, { round: 2, turn: 0 });
  await settled();
  assert.deepEqual(log.redrawn, ["a", "b"], "the round change redraws this fight's drawn cards only");
});

test("an answer to a team check redraws each card once, with the chat popped out or not", async () => {
  const { installCheckRequests } = await import("../module/apps/gc/request-check.mjs");
  installCheckRequests();
  const { card } = world();
  const request = card("request", { flags: { checkRequest: { id: "team", team: true, actorUuids: [] } } });
  request.author = { isGM: true };
  const answers = ["first", "second", "older"].map(id => card(id, { flags: { checkRequestId: "team" } }));
  const arrives = async () => {
    fire("createChatMessage", answers[1]);
    await settled();
  };
  const main = chatLog(["request", "first", "second"]),
    popout = chatLog(["request", "first", "second"]);
  // As Foundry's log does, the main one passes its redraw on to a pop-out that is open.
  main.updateMessage = async message => {
    main.redrawn.push(message.id);
    if (main.popout?.rendered) await main.popout.updateMessage(message);
  };
  globalThis.ui.chat = main;

  await arrives();
  assert.deepEqual(main.redrawn, ["request", "first"], "a card no log shows is not posted again");

  main.popout = popout;
  main.redrawn.length = 0;
  await arrives();
  assert.deepEqual(main.redrawn, ["request", "first"]);
  assert.deepEqual(popout.redrawn, ["request", "first"], "the pop-out draws each card once");

  // Where only the pop-out shows the cards, it still follows.
  main.drawn.clear();
  main.redrawn.length = popout.redrawn.length = 0;
  await arrives();
  assert.deepEqual(main.redrawn, []);
  assert.deepEqual(popout.redrawn, ["request", "first"]);
});
