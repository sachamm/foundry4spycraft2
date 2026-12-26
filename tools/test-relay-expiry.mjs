/**
 * A GC's answer given after a relayed request ran out of time (#731): the player has been told it failed, so nothing
 * is done and the GC is told. An answer given in time is carried out whole. Time is the server's clock throughout.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const clock = { now: 500_000 };
const cards = [],
  notices = [],
  dialogs = [];
let ids = 0;
/** What the GC does in the next review dialog: called with the dialog open, returns its values. */
let review = () => null;
const merge = (target, patch) => {
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split("."),
      last = keys.pop(),
      holder = keys.reduce((at, key) => (at[key] ??= {}), target);
    if (last.startsWith("==")) holder[last.slice(2)] = value;
    else holder[last] = value;
  }
};
globalThis.foundry = {
  utils: { escapeHTML, randomID: () => `id${++ids}` },
  applications: {
    api: {
      DialogV2: {
        input: async options => {
          dialogs.push(options);
          return review();
        }
      }
    }
  }
};
globalThis.ui = { notifications: { info: text => notices.push(text), warn: text => notices.push(text) } };
globalThis.ChatMessage = {
  create: async data => {
    const card = {
      ...data,
      update: async patch => merge(card, patch)
    };
    cards.push(card);
    return card;
  },
  getSpeaker: () => ({}),
  getWhisperRecipients: () => [{ id: "gc" }]
};
const node = () => ({
  children: [],
  append(...nodes) {
    this.children.push(...nodes);
  },
  addEventListener(_type, fn) {
    this.click = fn;
  }
});
globalThis.document = { createElement: node };
const documents = new Map();
globalThis.fromUuid = async uuid => documents.get(uuid) ?? null;
globalThis.fromUuidSync = uuid => documents.get(uuid) ?? null;
const player = { id: "p1", name: "Pat", isGM: false, active: true };
const gc = { id: "gc", name: "GC", isGM: true, active: true };
const users = new Map([player, gc].map(user => [user.id, user]));
globalThis.game = {
  user: gc,
  users: { get: id => users.get(id), activeGM: gc },
  time: {
    get serverTime() {
      return clock.now;
    }
  },
  settings: { get: (_scope, key) => (key === "relayTimeout" ? 60 : false) }
};

const { askGC, handleRelay, registerRelay, renderRelayAsk } = await import("../module/apps/gc-relay.mjs");
await import("../module/apps/gunslinger.mjs");
const { resolveAttack } = await import("../module/apps/damage-application.mjs");
const { requestCriticalReview } = await import("../module/apps/gc/npc-card-dice.mjs");
const { ActorOutcomes } = await import("../module/documents/actor/outcomes.mjs");
await import("../module/apps/actor-prompts/index.mjs");
const { activateCritical } = ActorOutcomes(class {}).prototype;

// The player's wait: the GC's 60 seconds, and ten more.
const WAIT = 70_000;
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const cardUp = async count => {
  while (cards.length < count) await settle();
  await settle();
};
/** Press Allow (or Decline) on a request card. */
const press = (card, index = 0) => {
  const html = node();
  renderRelayAsk(card, html);
  return html.children[0].children[index].click();
};
const send = (action, data = {}) =>
  handleRelay({ action, data, userId: "p1", expiresAt: clock.now + WAIT }, { user: player });
const state = card => card.flags.spycraft2.relayState;
const LATE = /after this request expired/;
test.beforeEach(() => {
  cards.length = notices.length = dialogs.length = 0;
  review = () => null;
});

test("Allow pressed after the time ran out does nothing, and the GC is told", async () => {
  let runs = 0;
  registerRelay("late", { describe: () => "Allow?", run: () => (runs += 1) });
  // This computer's timer has not fired (a page in the background): the server's clock decides.
  const pending = send("late");
  await cardUp(1);
  clock.now += 60_000;
  await press(cards[0]);
  const answer = await pending;
  assert.equal(runs, 0);
  assert.equal(answer.state, "expired");
  assert.match(answer.error, /did not answer in time/);
  assert.equal(state(cards[0]), "expired");
  assert.match(cards[0].content, LATE);
  assert.equal(notices.length, 1);
  assert.match(notices[0], LATE);
});

test("a request allowed in time is carried out whole, however long the work takes", async () => {
  registerRelay("slow", {
    describe: () => "Allow?",
    run: async () => {
      clock.now += 300_000;
      await settle();
      return "done";
    }
  });
  const pending = send("slow");
  await cardUp(1);
  clock.now += 59_000;
  await press(cards[0]);
  assert.deepEqual(await pending, { value: "done" });
  assert.equal(state(cards[0]), "done");
  assert.deepEqual(notices, []);
});

test("a request that reaches the GC after its time is neither asked nor run", async () => {
  let runs = 0;
  registerRelay("unasked", { run: () => (runs += 1) });
  registerRelay("asked", { describe: () => "Allow?", run: () => (runs += 1) });
  for (const action of ["unasked", "asked"]) {
    const answer = await handleRelay({ action, data: {}, userId: "p1", expiresAt: clock.now - 1 }, { user: player });
    assert.equal(answer.state, "expired", action);
  }
  assert.deepEqual([runs, cards.length], [0, 0]);
  // A time no request can have, or none at all, counts from when the request arrived.
  for (const expiresAt of [clock.now + 1e9, null, undefined, "soon"])
    assert.equal(
      (await handleRelay({ action: "unasked", userId: "p1", expiresAt }, { user: player })).error,
      undefined
    );
  assert.equal(runs, 4);
});

test("the player is told their request ran out, not that it never reached the GC", async () => {
  game.user = { ...player, can: () => true };
  let payload;
  gc.query = async (_name, data, { timeout }) => {
    payload = data;
    assert.equal(data.expiresAt, clock.now + timeout);
    clock.now += timeout;
    throw new Error("timed out");
  };
  try {
    await assert.rejects(askGC("late"), /did not answer in time\. If nothing has changed, ask again/);
    assert.ok(payload);
  } finally {
    game.user = gc;
    delete gc.query;
  }
});

/** A Gunslinger's Eye request from Pat, with the review open on the GC's client. */
function gunslinger() {
  const done = { spent: [], updates: [] };
  documents.set("Actor.hero", {
    uuid: "Actor.hero",
    documentName: "Actor",
    type: "agent",
    name: "Hero",
    system: { activeFeatNames: ["Gunslinger's Eye"] },
    flags: {},
    usagePeriods: { mission: "m1" },
    limitedUseStatus: [{ id: "gunslingersEye", remaining: 1 }],
    testUserPermission: () => true,
    update: async patch => done.updates.push(patch),
    useLimitedAbility: async (id, perform) => {
      done.spent.push(id);
      // Longer than the player waits: work begun in time is still finished.
      clock.now += 300_000;
      return perform();
    }
  });
  documents.set("Actor.guard", {
    uuid: "Actor.guard",
    documentName: "Actor",
    type: "npc",
    name: "Guard",
    system: { attack: { ranged: 7 }, initiative: { total: 5 }, activeFeatSelections: [] }
  });
  return done;
}

test("Gunslinger's Eye confirmed after the time ran out whispers nothing and spends no use", async () => {
  const done = gunslinger();
  review = () => ((clock.now += 60_000), {});
  const pending = send("gunslingersEye", { actorUuid: "Actor.hero", targetUuid: "Actor.guard" });
  await cardUp(1);
  await press(cards[0]);
  assert.equal((await pending).state, "expired");
  assert.equal(dialogs.length, 1);
  assert.deepEqual(done, { spent: [], updates: [] });
  assert.equal(cards.length, 1, "nothing whispered");
  assert.equal(state(cards[0]), "expired");
  assert.match(notices.join(), LATE);
});

test("Gunslinger's Eye confirmed in time is whispered and spent, though the work outlasts the request", async () => {
  const done = gunslinger();
  review = () => ((clock.now += 59_000), {});
  const pending = send("gunslingersEye", { actorUuid: "Actor.hero", targetUuid: "Actor.guard" });
  await cardUp(1);
  await press(cards[0]);
  assert.deepEqual(await pending, { value: true });
  assert.deepEqual(done.spent, ["gunslingersEye"]);
  assert.equal(done.updates.length, 1);
  assert.match(cards[1].content, /ranged attack bonus 7/);
  assert.equal(state(cards[0]), "done");
  assert.deepEqual(notices, []);
});

/** A confirmed threat on Pat's roll, whose critical Pat asks for from their own client. */
function critical() {
  const actor = {
    id: "ace",
    uuid: "Actor.ace",
    type: "agent",
    name: "Ace",
    isOwner: true,
    system: { actionDice: { value: 3 } },
    flags: {},
    usagePeriods: {},
    actionDiceFundingSystem: {},
    testUserPermission: () => true,
    activateCritical
  };
  const roll = {
    id: "roll",
    uuid: "ChatMessage.roll",
    isOwner: true,
    flags: {
      spycraft2: {
        checkKind: "skill",
        actorUuid: actor.uuid,
        rawTotal: 25,
        effectiveTotal: 25,
        naturalDie: 20,
        threatConfirmed: true,
        successConfirmed: true
      }
    },
    updates: [],
    async update(patch) {
      this.updates.push(patch);
      merge(this, patch);
    }
  };
  documents.set(actor.uuid, actor);
  documents.set(roll.uuid, roll);
  /** The request as Pat's client sends it; the GC's client answers it here. */
  const ask = () => {
    const sentAt = clock.now;
    gc.query = async (_name, data) => {
      game.user = gc;
      return handleRelay({ ...data, expiresAt: sentAt + WAIT }, { user: player });
    };
    game.user = { ...player, can: () => true };
    return requestCriticalReview(roll, actor);
  };
  return { actor, roll, ask };
}

test("a player's critical confirmed after the time ran out spends nothing and leaves the roll as it was", async () => {
  const { actor, roll, ask } = critical();
  review = () => ((clock.now += 60_000), { kind: "success", baseCost: 1, effect: "Finds the safe" });
  const pending = ask();
  pending.catch(() => {});
  await cardUp(1);
  await press(cards[0]);
  await assert.rejects(pending, /did not answer in time/);
  assert.equal(dialogs.length, 1);
  assert.equal(roll.flags.spycraft2.criticalSuccess, undefined);
  assert.equal(actor.system.actionDice.value, 3);
  assert.equal(roll.flags.spycraft2.criticalRequest.state, "failed");
  assert.match(roll.flags.spycraft2.criticalRequest.reason, /did not answer in time/);
  assert.equal(state(cards[0]), "expired");
  assert.match(notices.join(), LATE);
});

test("a critical asked again while its first review is still open is answered by that review", async () => {
  const { actor, roll, ask } = critical();
  let finish;
  review = () => new Promise(resolve => (finish = resolve));
  let paid = 0;
  const real = actor.activateCritical;
  actor.activateCritical = async function (message, options) {
    // The payment itself is not under test: what the review confirms is.
    await real.call(this, message, options).catch(error => {
      if (error?.relayState) throw error;
    });
    paid += 1;
    return true;
  };
  const first = ask();
  first.catch(() => {});
  await cardUp(1);
  await press(cards[0]);
  while (!finish) await settle();
  // Pat's client gave up on the first request, and asks again.
  clock.now += WAIT;
  await roll.update({ "flags.spycraft2.criticalRequest.state": "failed" });
  const second = ask();
  await cardUp(2);
  await press(cards[1]);
  await settle();
  finish({ kind: "success", baseCost: 1, effect: "Finds the safe" });
  const result = await second;
  assert.match(result.cardStatus, /activated Ace's critical/);
  assert.equal(paid, 1);
  assert.equal(roll.flags.spycraft2.criticalRequest.state, "complete");
  assert.doesNotMatch(notices.join(), LATE);
});

/** Pat's shot stopped only by cover (14 against Defense 12, +4 for the cover), and the ruling Pat asks the GC for. */
function coverShot({ grade = 2, ...request } = {}) {
  const attacker = {
    id: "shooter",
    uuid: "Actor.shooter",
    type: "agent",
    name: "Shooter",
    isOwner: true,
    system: { activeFeatNames: [] },
    flags: {},
    confirmed: 0,
    async confirmCheckOutcome(message, { succeeded }) {
      this.confirmed += 1;
      await message.update({ "flags.spycraft2.successConfirmed": succeeded });
      return message.flags.spycraft2;
    }
  };
  const target = {
    uuid: "Actor.target",
    type: "agent",
    name: "Target",
    isOwner: true,
    hasPlayerOwner: true,
    system: { defense: { total: 12 } },
    statuses: new Set()
  };
  const input = { targetUuid: target.uuid, defense: 12, cover: grade };
  const card = {
    id: "shot",
    uuid: "ChatMessage.shot",
    isAuthor: true,
    flags: {
      spycraft2: {
        checkKind: "attack",
        actorUuid: attacker.uuid,
        weaponUuid: "Actor.shooter.Item.gun",
        rawTotal: 14,
        effectiveTotal: 14,
        naturalDie: 10,
        threat: 20,
        error: 1,
        attackContext: { ranged: true, targetActorUuid: target.uuid },
        coverRequest: { id: "ask", state: "waiting", userId: "p1", gcId: "gc", input, ...request }
      }
    },
    update: async patch => merge(card, patch)
  };
  for (const document of [attacker, target, card]) documents.set(document.uuid, document);
  game.messages = new Map([[card.id, card]]);
  const action = request.kind === "lowered" ? "resolveLoweredCover" : "resolveCoverAttack";
  return {
    attacker,
    card,
    check: () => card.flags.spycraft2,
    ask: () => send(action, { messageId: card.id, input: card.flags.spycraft2.coverRequest.input })
  };
}
const WALL = { name: "Wall", characterType: "object" };

for (const [ruling, answer] of [
  ["Cover stops it", "coverStops"],
  ["the cover that was struck", WALL]
])
  test(`a first cover ruling (${ruling}) after the time ran out changes nothing, and the GC is told`, async () => {
    const { attacker, card, check, ask } = coverShot();
    review = () => ((clock.now += 60_000), answer);
    const before = structuredClone(check()),
      pending = ask();
    await cardUp(1);
    await press(cards[0]);
    const result = await pending;
    assert.equal(dialogs.length, 1);
    assert.equal(result.state, "expired");
    assert.match(result.error, /did not answer in time/);
    // Only the request is closed, with why: the card offers to ask again and does not say the GC declined.
    const { coverRequest, ...rest } = check(),
      { coverRequest: asked, ...unchanged } = before;
    assert.deepEqual(rest, unchanged);
    assert.deepEqual(coverRequest, { ...asked, state: "failed", reason: result.error });
    assert.equal(attacker.confirmed, 0);
    assert.equal(state(cards[0]), "expired");
    assert.match(cards[0].content, LATE);
    assert.equal(notices.length, 1);
    assert.match(notices[0], LATE);

    // Asked again, the same ruling in time settles or saves as usual.
    await card.update({ "flags.spycraft2.coverRequest.state": "waiting" });
    review = () => answer;
    const again = ask();
    await cardUp(2);
    await press(cards[1]);
    assert.deepEqual(await again, { value: true });
    assert.equal(check().coverRequest.state, "complete");
  });

for (const [how, cover, ruling] of [
  ["the same way", 2, WALL],
  ["for other cover", 3, WALL],
  ["for other cover the GC says stops it", 3, "coverStops"]
])
  test(`cover asked again ${how} while its first review is still open`, async () => {
    const { card, check, ask } = coverShot();
    let finish;
    review = () => new Promise(resolve => (finish = resolve));
    const first = ask();
    await cardUp(1);
    await press(cards[0]);
    while (!finish) await settle();
    // Pat's client gave up on the first request, and asks again.
    clock.now += WAIT;
    const asked = check().coverRequest;
    await card.update({
      "flags.spycraft2.coverRequest": { ...asked, id: "again", input: { ...asked.input, cover } }
    });
    const second = ask();
    await cardUp(2);
    await press(cards[1]);
    await settle();
    finish(ruling);
    const answers = await Promise.all([first, second]);
    assert.equal(dialogs.length, 1);
    if (cover === 2) {
      assert.deepEqual(answers, [{ value: true }, { value: true }]);
      assert.equal(check().coverAwaiting.criticalName, "Wall");
      assert.equal(check().coverRequest.state, "complete");
    } else {
      assert.match(answers[1].error, /attack changed/);
      assert.match(check().coverRequest.reason, /attack changed/);
      assert.equal(check().attackResolution, undefined);
      assert.equal(check().coverAwaiting, undefined);
      assert.equal(check().coverRequest.state, "failed");
    }
    assert.doesNotMatch(notices.join(), LATE);
  });

test("a late review the GC then resolves directly from the card is the GC's own ruling", async () => {
  const { card, check, ask } = coverShot();
  let finish;
  review = () => new Promise(resolve => (finish = resolve));
  const pending = ask();
  await cardUp(1);
  await press(cards[0]);
  while (!finish) await settle();
  clock.now += WAIT;
  await card.update({ "flags.spycraft2.coverRequest.state": "failed" });
  const own = resolveAttack(card, check().coverRequest.input);
  finish("coverStops");
  assert.equal((await own).coverStopped, true);
  await pending;
  assert.equal(check().coverRequest.state, "complete");
  assert.deepEqual(notices, []);
});

test("a lowered cover ruled on too late leaves the card ready to resolve again", async () => {
  const { check, ask } = coverShot({ kind: "lowered" });
  review = () => ((clock.now += 60_000), WALL);
  const pending = ask();
  await cardUp(1);
  await press(cards[0]);
  assert.equal((await pending).state, "expired");
  assert.equal(check().coverRequest.state, "cancelled");
  assert.equal(check().coverAwaiting, undefined);
  assert.equal(check().attackResolution, undefined);
});

test("a cover ruling confirmed in time is saved whole, and its review continues after the request's time", async () => {
  const { attacker, card, check, ask } = coverShot();
  const confirm = attacker.confirmCheckOutcome;
  // Longer than the player waits: work begun in time is still finished.
  attacker.confirmCheckOutcome = function (...args) {
    clock.now += 300_000;
    return confirm.apply(this, args);
  };
  review = () => ((clock.now += 59_000), WALL);
  const pending = ask();
  await cardUp(1);
  await press(cards[0]);
  assert.deepEqual(await pending, { value: true });
  assert.equal(check().coverAwaiting.criticalName, "Wall");
  assert.equal(check().coverContactConfirmed, check().coverAwaiting.id);
  assert.deepEqual(notices, []);

  // The GC goes on from the card, long after the request ended: the original damage, then its cover save.
  const claimId = "claim";
  const damage = {
    id: "damage",
    uuid: "ChatMessage.damage",
    flags: {
      spycraft2: {
        checkKind: "damage",
        actorUuid: attacker.uuid,
        effectiveTotal: 10,
        sourceAttack: { uuid: card.uuid, claimId }
      }
    },
    update: async patch => merge(damage, patch)
  };
  documents.set(damage.uuid, damage);
  attacker.flags.spycraft2 = {
    attackDamageHits: { [card.id]: { slots: [{ index: 1, state: "posted", claimId, messageUuid: damage.uuid }] } }
  };
  review = () => ({ result1: "held", remaining1: 0, confirmed: true });
  const settled = await resolveAttack(card);
  assert.equal(settled.hit, false);
  assert.equal(check().coverInterception.state, "complete");
  assert.deepEqual(notices, []);
});
