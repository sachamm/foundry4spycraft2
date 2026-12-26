import test from "node:test";
import assert from "node:assert/strict";
import { blastExposurePlan } from "../module/rules/blast-exposure.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

// The relay talks to Foundry globals; give it the few it needs before it loads.
const updates = [];
const players = new Map();
const message = {
  id: "m1",
  uuid: "ChatMessage.m1",
  isAuthor: false,
  flags: {
    spycraft2: { actorUuid: "Actor.a1", damageApplied: [{ targetUuid: "x", name: "X", damage: 1, kind: "lethal" }] }
  },
  async update(change) {
    updates.push(change);
  }
};
// Damage cards rolled from attack m1 (and one from another attack), each with the target it was applied to.
const appliedTo = targetUuid => ({ damageAppliedBy: { r1: { targetUuid, name: "T", damage: 6, kind: "lethal" } } });
const damageCards = {
  d1: { flags: { spycraft2: { sourceAttack: { uuid: "ChatMessage.m1" }, ...appliedTo("Actor.t1") } } },
  d2: { flags: { spycraft2: { sourceAttack: { uuid: "ChatMessage.m9" }, ...appliedTo("Actor.t1") } } },
  d3: { flags: { spycraft2: { sourceAttack: { uuid: "ChatMessage.m1" }, ...appliedTo("y") } } }
};
const actor = { testUserPermission: (user, level) => level === "OWNER" && user.id === "owner" };
const confirms = [];
let confirmAnswer = true;
let nextId = 0;
globalThis.foundry = {
  utils: { escapeHTML, randomID: () => `id${++nextId}` },
  applications: {
    api: {
      DialogV2: {
        confirm: async options => {
          confirms.push(options);
          return confirmAnswer;
        }
      }
    }
  }
};
// "Actor.t1" is a character the user "other" owns: the target of someone else's attack.
const targetActor = { testUserPermission: (user, level) => level === "OWNER" && user.id === "other" };
globalThis.fromUuid = async uuid => (uuid === "Actor.a1" ? actor : uuid === "Actor.t1" ? targetActor : null);
const warnings = [];
globalThis.ui = { notifications: { warn: text => warnings.push(text), info() {} } };
const settings = { relayAutoApprove: false };
globalThis.game = {
  user: { id: "owner", isGM: false, name: "Player" },
  users: { get: id => players.get(id), activeGM: null },
  messages: { get: id => (id === "m1" ? message : damageCards[id]) },
  settings: { get: (_scope, key) => settings[key] }
};
players.set("owner", { id: "owner", name: "Player", isGM: false });
players.set("other", { id: "other", name: "Other", isGM: false });

const {
  askGC,
  outgoingRequests,
  handleRelay: receiveRelay,
  markCard,
  registerRelay,
  RELAY_QUERY
} = await import("../module/apps/gc-relay.mjs");
// Ordinary fixtures provide the same sender context as Foundry's query dispatcher.
const handleRelay = payload => receiveRelay(payload, { user: players.get(payload?.userId) });

test("relay identity comes from query context: another owner's id and a missing sender are refused", async () => {
  updates.length = 0;
  const payload = {
    action: "markCard",
    userId: "owner",
    data: { messageId: "m1", key: "pendingSave.rolled", value: true }
  };
  for (const context of [undefined, {}, { user: players.get("other") }, { user: { id: "ghost" } }]) {
    assert.match((await receiveRelay(payload, context)).error, /does not match its sender/);
  }
  assert.equal(updates.length, 0);
  assert.deepEqual(await receiveRelay(payload, { user: players.get("owner") }), { value: true });
  assert.equal(updates.length, 1);
});

test("the GC's client marks a card for the character's own player and nobody else", async () => {
  updates.length = 0;
  assert.deepEqual(
    await handleRelay({
      action: "markCard",
      userId: "owner",
      data: { messageId: "m1", key: "pendingSave.rolled", value: true }
    }),
    { value: true }
  );
  assert.deepEqual(updates, [{ "flags.spycraft2.pendingSave.rolled": true }]);
  const refused = await handleRelay({
    action: "markCard",
    userId: "other",
    data: { messageId: "m1", key: "pendingSave.rolled", value: true }
  });
  assert.match(refused.error, /own player/);
  assert.equal(updates.length, 1);
});

test("only listed flags with the expected values can be set", async () => {
  updates.length = 0;
  for (const data of [
    { messageId: "m1", key: "resolved", value: true },
    { messageId: "m1", key: "pendingSave.rolled", value: false },
    { messageId: "m1", key: "firstAid", value: true },
    { messageId: "nope", key: "pendingSave.rolled", value: true }
  ])
    assert.match((await handleRelay({ action: "markCard", userId: "owner", data })).error, /cannot be marked/);
  assert.equal(updates.length, 0);
});

test("a contained blast's extra dice are kept on a card its roller did not post (#616)", async () => {
  updates.length = 0;
  const mark = value =>
    handleRelay({ action: "markCard", userId: "owner", data: { messageId: "m1", key: "containedBlast", value } });
  assert.deepEqual(await mark({ increments: 2, bonus: 15 }), { value: true });
  assert.deepEqual(updates, [{ "flags.spycraft2.containedBlast": { increments: 2, bonus: 15 } }]);
  // 2d6 for each increment cut off, 20 increments at most: anything else is not what the dice can give.
  for (const value of [
    { increments: 2, bonus: 25 },
    { increments: 2, bonus: 3 },
    { increments: 21, bonus: 60 },
    { increments: 0, bonus: 0 },
    { bonus: 7 }
  ])
    assert.match((await mark(value)).error, /cannot be marked/);
  assert.equal(updates.length, 1);
});

test("an applied-damage entry is added to the ones already there", async () => {
  updates.length = 0;
  const entry = { targetUuid: "y", name: "Y", damage: 7, kind: "subdual" };
  await handleRelay({
    action: "markCard",
    userId: "owner",
    data: { messageId: "m1", key: "damageAppliedEntry", value: entry }
  });
  // A keyed record: it never rewrites the records already on the card.
  const [[path, value]] = Object.entries(updates[0]);
  assert.match(path, /^flags\.spycraft2\.damageAppliedBy\.id\d+$/);
  assert.deepEqual(value, entry);
});

test("blast reviews append separate validated evidence and refuse altered ring damage", async () => {
  updates.length = 0;
  const review = blastExposurePlan(20, [{ uuid: "Actor.target", distanceFeet: 5 }], 5, { routeConfirmed: true });
  const data = { messageId: "m1", key: "blastExposureReview", value: review };
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await handleRelay({ action: "markCard", userId: "owner", data }), { value: true });
  const paths = updates.map(row => Object.keys(row)[0]);
  assert.notEqual(paths[0], paths[1]);
  assert.match(paths[0], /^flags\.spycraft2\.blastExposureReviewsBy\.id\d+$/);
  const forged = { ...review, targets: [{ ...review.targets[0], damage: 20 }] };
  assert.match(
    (await handleRelay({ action: "markCard", userId: "owner", data: { ...data, value: forged } })).error,
    /cannot be marked/
  );
  assert.equal(updates.length, 2);
});

test("the player whose character took the damage may record it on the attacker's card, and only that", async () => {
  updates.length = 0;
  const entry = { targetUuid: "Actor.t1", name: "T", damage: 6, kind: "lethal" };
  const data = { messageId: "m1", key: "damageAppliedEntry", value: entry };
  assert.deepEqual(await handleRelay({ action: "markCard", userId: "other", data }), { value: true });
  assert.deepEqual(Object.values(updates[0]).at(-1), entry);
  // Damage to a character that user does not own, and any other mark, are still refused.
  const elsewhere = { ...data, value: { ...entry, targetUuid: "y" } };
  assert.match((await handleRelay({ action: "markCard", userId: "other", data: elsewhere })).error, /own player/);
  const otherMark = { messageId: "m1", key: "pendingSave.rolled", value: true };
  assert.match((await handleRelay({ action: "markCard", userId: "other", data: otherMark })).error, /own player/);
  assert.equal(updates.length, 1);
});

test("the player who took a critical shot on their own character may mark the attack's critical as used", async () => {
  updates.length = 0;
  const mark = damageMessageId => ({ messageId: "m1", key: "criticalShotApplied", value: { damageMessageId } });
  assert.deepEqual(await handleRelay({ action: "markCard", userId: "other", data: mark("d1") }), { value: true });
  assert.deepEqual(updates, [{ "flags.spycraft2.criticalShotApplied": { damageMessageId: "d1" } }]);
  // A damage card from another attack, one applied to someone else, or one that does not exist proves nothing.
  for (const id of ["d2", "d3", "missing"])
    assert.match((await handleRelay({ action: "markCard", userId: "other", data: mark(id) })).error, /own player/, id);
  assert.equal(updates.length, 1);
});

test("an unknown request or user is answered with an error, never thrown", async () => {
  assert.ok((await handleRelay({ action: "nothing", userId: "owner" })).error);
  assert.ok((await handleRelay({ action: "markCard", userId: "ghost", data: {} })).error);
  assert.ok((await handleRelay()).error);
});

test("a described request waits for Allow on a card in the GC's chat unless the world setting skips the question", async () => {
  const { renderRelayAsk } = await import("../module/apps/gc-relay.mjs");
  const ran = [],
    cards = [];
  globalThis.ChatMessage = {
    create: async data => {
      const card = {
        ...data,
        async update(change) {
          Object.assign(this, { content: change.content });
          this.flags.spycraft2.relayAnswered = true;
        }
      };
      cards.push(card);
      return card;
    }
  };
  // Just enough DOM to lay out and click the card's buttons.
  const node = () => ({
    children: [],
    listeners: {},
    append(...n) {
      this.children.push(...n);
    },
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    }
  });
  globalThis.document = { createElement: node };
  const answer = async (allowed, run) => {
    const pending = run();
    while (!cards.length || cards.at(-1).flags.spycraft2.relayAnswered) await new Promise(r => setTimeout(r, 0));
    game.user.isGM = true;
    const html = node();
    renderRelayAsk(cards.at(-1), html);
    game.user.isGM = false;
    const [allow, decline] = html.children[0].children;
    await (allowed ? allow : decline).listeners.click();
    return pending;
  };
  registerRelay("testAction", { describe: () => "Allow?", run: data => (ran.push(data), "done") });
  const declined = await answer(false, () => handleRelay({ action: "testAction", userId: "owner", data: { n: 1 } }));
  assert.match(declined.error, /declined/);
  assert.equal(declined.state, "declined");
  assert.equal(ran.length, 0);
  assert.match(cards[0].content, /Declined/);
  const allowed = await answer(true, () => handleRelay({ action: "testAction", userId: "owner", data: { n: 2 } }));
  assert.deepEqual(allowed, { value: "done" });
  assert.match(cards[1].content, /Allowed and applied/);
  assert.match(cards[1].content, /<details><summary>Request details<\/summary><p>Allow\?<\/p><\/details>/);
  assert.doesNotMatch(cards[1].content, /Applying…|Answer by/);
  assert.equal(cards.length, 2);
  assert.equal(confirms.length, 0, "no blocking dialog");
  settings.relayAutoApprove = true;
  await handleRelay({ action: "testAction", userId: "owner", data: { n: 3 } });
  assert.equal(cards.length, 2, "no question when requests are applied without asking");
  // A concern (an amount raised, a card the requester did not post) asks even then, and says why.
  registerRelay("concernedAction", {
    describe: () => "Allow?",
    concerns: data => [data.raised ? "Damage raised from 5 to 9." : null],
    run: data => (ran.push(data), "done")
  });
  await handleRelay({ action: "concernedAction", userId: "owner", data: { n: 4 } });
  assert.equal(cards.length, 2, "nothing to flag, so no question");
  const flagged = await answer(true, () =>
    handleRelay({ action: "concernedAction", userId: "owner", data: { n: 5, raised: true } })
  );
  assert.deepEqual(flagged, { value: "done" });
  assert.equal(cards.length, 3);
  assert.match(cards[2].content, /Damage raised from 5 to 9\./);
  settings.relayAutoApprove = false;
  assert.deepEqual(ran, [{ n: 2 }, { n: 3 }, { n: 4 }, { n: 5, raised: true }]);
  const outcomes = [
    { label: "First", status: "applied", report: ["Vitality reduced by 2."] },
    { label: "Second", status: "review", reason: "Interrupted <write>" },
    { label: "Third", status: "notApplied", reason: "Target unavailable" }
  ];
  let batches = 0;
  registerRelay("applyDamageMany", {
    describe: () => "Allow batch?",
    run: () => {
      batches++;
      return { done: ["First"], missed: ["Second", "Third"], outcomes };
    }
  });
  const batch = await answer(true, () =>
    handleRelay({
      action: "applyDamageMany",
      userId: "owner",
      data: { messageId: "batch", inputs: [{ targetUuid: "first" }, { targetUuid: "second" }] }
    })
  );
  assert.deepEqual(batch.value.outcomes, outcomes);
  assert.match(cards.at(-1).content, /Applied to First.*Vitality reduced by 2/);
  assert.match(cards.at(-1).content, /Second needs GC review.*Interrupted &lt;write&gt;/);
  assert.match(cards.at(-1).content, /Not applied to Third/);
  assert.equal((cards.at(-1).content.match(/<li>/g) ?? []).length, 3);
  const { settleAppliedRequests } = await import("../module/apps/gc-relay.mjs");
  damageCards.batch = { id: "batch", flags: { spycraft2: {} } };
  const previousCards = cards.length;
  const pending = handleRelay({
    action: "applyDamageMany",
    userId: "owner",
    data: {
      messageId: "batch",
      inputs: [{ targetUuid: "first" }, { targetUuid: "hidden", hideTargetName: true }]
    }
  });
  while (cards.length === previousCards) await new Promise(resolve => setTimeout(resolve, 0));
  damageCards.batch.flags.spycraft2.damageAppliedBy = {
    one: { targetUuid: "first", name: "First", damage: 5, kind: "lethal" },
    two: { targetUuid: "hidden", name: "Private NPC", damage: 5, kind: "lethal" }
  };
  game.user.isGM = true;
  settleAppliedRequests(damageCards.batch);
  game.user.isGM = false;
  const completed = await pending;
  assert.equal(batches, 1, "applying the pending targets directly does not repeat the batch");
  assert.deepEqual(completed.value.done, ["First", "the target"]);
  assert.ok(completed.value.outcomes.every(row => row.status === "alreadyApplied"));
  assert.doesNotMatch(JSON.stringify(completed), /Private NPC/);
  delete damageCards.batch;
  settings.relayAutoApprove = true;
  let reviewed = 0;
  registerRelay("explicitReview", {
    alwaysAsk: true,
    acceptLabel: "Review critical",
    describe: () => "Review this critical before spending dice.",
    resultLabel: value => (value ? "Activated." : "Review closed."),
    run() {
      reviewed++;
      assert.match(cards.at(-1).content, /Review in progress/);
      return false;
    }
  });
  const closed = await answer(true, () => handleRelay({ action: "explicitReview", userId: "owner" }));
  assert.deepEqual(closed, { value: false });
  assert.equal(reviewed, 1);
  assert.equal(cards.at(-1).flags.spycraft2.relayAcceptLabel, "Review critical");
  assert.match(cards.at(-1).content, /Review closed/);
  assert.doesNotMatch(cards.at(-1).content, /Allowed and applied|Review in progress/);
  // A request that marks its source card while it waits: marked before the question, cleared after either answer.
  const marks = [];
  registerRelay("markedReview", {
    alwaysAsk: true,
    describe: () => "Review?",
    pending: data => marks.push(["pending", data.n]),
    settled: data => marks.push(["settled", data.n]),
    run: () => (marks.push(["run"]), true)
  });
  await answer(false, () => handleRelay({ action: "markedReview", userId: "owner", data: { n: 1 } }));
  await answer(true, () => handleRelay({ action: "markedReview", userId: "owner", data: { n: 2 } }));
  assert.deepEqual(marks, [["pending", 1], ["settled", 1], ["pending", 2], ["run"], ["settled", 2]]);
  settings.relayAutoApprove = false;
});

test("a relayed request claiming to come from a GC is refused: a GC's client never relays", async () => {
  players.set("gm", { id: "gm", name: "GC", isGM: true });
  updates.length = 0;
  const spoofed = await handleRelay({
    action: "markCard",
    userId: "gm",
    data: { messageId: "m1", key: "pendingSave.rolled", value: true }
  });
  assert.match(spoofed.error, /cannot come from a GC/);
  assert.equal(updates.length, 0);
  players.delete("gm");
});

test("a player's request goes to the active GC and its refusal comes back as an error", async () => {
  await assert.rejects(askGC("testAction", {}), /No GC is connected/);
  // When the player stops waiting, on the server's clock: the GC's 110 seconds, and ten more.
  game.time = { serverTime: 5000 };
  const sent = [];
  game.users.activeGM = {
    query: async (name, payload) => {
      sent.push([name, payload]);
      return payload.data.fail ? { error: "The GC declined the request." } : { value: 5 };
    }
  };
  assert.equal(await askGC("testAction", { a: 1 }), 5);
  assert.deepEqual(sent[0], [
    RELAY_QUERY,
    { action: "testAction", data: { a: 1 }, userId: "owner", expiresAt: 5000 + 120000 }
  ]);
  await assert.rejects(askGC("testAction", { fail: true }), /declined/);
  game.users.activeGM = { query: async () => Promise.reject(new Error("User is not active")) };
  await assert.rejects(askGC("testAction", {}), /did not reach the GC/);
  await assert.rejects(askGC("unregistered", {}), /does not know/);
  game.users.activeGM = null;
  delete game.time;
});

test("a request whose GC leaves ends at once with the reason, not at the query's own time (#613)", async () => {
  const before = globalThis.Hooks,
    priorGM = game.users.activeGM,
    events = [],
    listeners = new Map();
  let next = 0;
  globalThis.Hooks = {
    callAll: (event, ...args) => events.push([event, ...args]),
    on: (event, fn) => listeners.set((next += 1), [event, fn]) && next,
    off: (event, id) => listeners.delete(id)
  };
  const connection = (user, connected) =>
    [...listeners.values()].filter(([event]) => event === "userConnected").forEach(([, fn]) => fn(user, connected));
  // Foundry does not end a query whose recipient left: this one never answers.
  const lead = { id: "gc1", query: () => new Promise(() => {}) };
  game.users.activeGM = lead;
  try {
    const asked = askGC("testAction", { messageId: "card" });
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(outgoingRequests(), 1);
    // Somebody else coming or going, and this GC's own arrival, end nothing.
    connection({ id: "player2" }, false);
    connection({ id: "gc1" }, true);
    // The lead leaves and another GC leads: the player is told to ask again.
    game.users.activeGM = { id: "gc2", query: async () => ({ value: 1 }) };
    connection({ id: "gc1" }, false);
    await assert.rejects(asked, /^Error: The GC left before answering\. If nothing has changed, ask again\.$/);
    assert.equal(outgoingRequests(), 0);
    assert.equal(listeners.size, 0, "the listener is taken off");
    const answered = events.filter(e => e[0] === "spycraft2.relayAnswered");
    assert.deepEqual(
      [answered.length, answered[0][2], answered[0][4].state, answered[0][4].messageId],
      [1, false, "failed", "card"]
    );
    // The last GC leaves: asking again waits for one.
    game.users.activeGM = lead;
    const alone = askGC("testAction", {});
    await new Promise(resolve => setTimeout(resolve, 0));
    game.users.activeGM = null;
    connection({ id: "gc1" }, false);
    await assert.rejects(alone, /The GC left before answering\. If nothing has changed, ask again when a GC is here\./);
    // An answer that comes in time is untouched, and its listener goes too.
    game.users.activeGM = { id: "gc2", query: async () => ({ value: 7 }) };
    assert.equal(await askGC("testAction", {}), 7);
    assert.equal(listeners.size, 0);
  } finally {
    globalThis.Hooks = before;
    game.users.activeGM = priorGM;
  }
});

test("each outgoing query carries its own card and request identity in feedback hooks", async () => {
  const before = globalThis.Hooks,
    priorGM = game.users.activeGM,
    events = [];
  globalThis.Hooks = { callAll: (event, ...args) => events.push([event, ...args]) };
  game.users.activeGM = {
    query: async () => {
      throw Error("Disconnected");
    }
  };
  try {
    await assert.rejects(askGC("testAction", { messageUuid: "ChatMessage.first" }), /did not reach/);
    await assert.rejects(askGC("testAction", { messageId: "second" }), /did not reach/);
    const sent = events.filter(e => e[0] === "spycraft2.relaySent"),
      answered = events.filter(e => e[0] === "spycraft2.relayAnswered");
    assert.notEqual(sent[0][2].id, sent[1][2].id);
    assert.deepEqual(
      sent.map(e => e[2].messageId),
      ["first", "second"]
    );
    assert.deepEqual(
      answered.map(e => e[4].id),
      sent.map(e => e[2].id)
    );
    assert.ok(answered.every(e => e[4].state === "failed"));
  } finally {
    globalThis.Hooks = before;
    game.users.activeGM = priorGM;
  }
});

test("marking a card someone else posted goes through the GC, and a failure warns once", async () => {
  updates.length = 0;
  warnings.length = 0;
  const asked = [];
  game.users.activeGM = { query: async (_name, payload) => (asked.push(payload), handleRelay(payload)) };
  assert.equal(await markCard(message, "hazardSave.resolved"), true);
  assert.equal(asked[0].action, "markCard");
  assert.deepEqual(updates, [{ "flags.spycraft2.hazardSave.resolved": true }]);
  game.users.activeGM = null;
  assert.equal(await markCard(message, "hazardSave.resolved"), false);
  assert.equal(warnings.length, 1);
  assert.equal(await markCard(message, "hazardSave.resolved", true, { quiet: true }), false);
  assert.equal(warnings.length, 1);
  // The author updates his own card directly.
  updates.length = 0;
  assert.equal(await markCard({ ...message, isAuthor: true }, "pendingSave.rolled"), true);
  assert.equal(updates.length, 1);
});

test("a request card the GC's reload dropped says it was lost, and the timeout is a world setting", async () => {
  const { markLostRequests, askTimeoutSeconds, pendingRequests } = await import("../module/apps/gc-relay.mjs");
  const updated = [];
  const card = {
    content: "<p>Allow?</p>",
    flags: { spycraft2: { relayAsk: "gone" } },
    update: async change => updated.push(change)
  };
  assert.equal(await markLostRequests([card, { flags: {} }]), 1);
  assert.match(updated[0].content, /Lost when this GC&#x27;s client reloaded/);
  assert.equal(updated[0]["flags.spycraft2.relayState"], "lost");
  const interrupted = {
    ...card,
    flags: { spycraft2: { relayAsk: "interrupted", relayAnswered: true, relayState: "applying" } }
  };
  assert.equal(await markLostRequests([interrupted]), 1);
  assert.match(updated.at(-1).content, /Check whether it was applied before retrying/);
  assert.equal(updated.at(-1)["flags.spycraft2.relayState"], "review");
  assert.equal(pendingRequests(), 0);
  settings.relayTimeout = 60;
  assert.equal(askTimeoutSeconds(), 60);
  settings.relayTimeout = 3;
  assert.equal(askTimeoutSeconds(), 110, "a value below 15 s falls back to the default");
  delete settings.relayTimeout;
});

test("a player's Defense reaching the attack card is announced to the GC", async () => {
  updates.length = 0;
  const notices = [],
    info = ui.notifications.info;
  ui.notifications.info = text => notices.push(text);
  const check = message.flags.spycraft2;
  const before = { ...check };
  // An NPC's attack on "Actor.t1", whose player answers with a Defense.
  Object.assign(check, {
    checkKind: "attack",
    attackContext: { targetActorUuid: "Actor.t1" }
  });
  targetActor.name = "Vector";
  try {
    const answer = await handleRelay({
      action: "markCard",
      userId: "other",
      data: { messageId: "m1", key: "incomingDefense", value: { targetUuid: "Actor.t1", total: 14, cover: 0 } }
    });
    assert.deepEqual(answer, { value: true });
    assert.match(notices.at(-1), /^Vector checked Defense 14\./);
    // The Defense and the end of the wait for it reach the card in one change (#616).
    check.defenseResponsePending = { targetUuid: "Actor.t1", state: "waiting" };
    updates.length = 0;
    await handleRelay({
      action: "markCard",
      userId: "other",
      data: { messageId: "m1", key: "incomingDefense", value: { targetUuid: "Actor.t1", total: 15, cover: 0 } }
    });
    assert.equal(updates.length, 1);
    assert.equal(updates[0]["flags.spycraft2.defenseResponsePending.state"], "complete");
    assert.equal(updates[0]["flags.spycraft2.incomingDefense"].total, 15);
  } finally {
    for (const key of Object.keys(check)) delete check[key];
    Object.assign(check, before);
    ui.notifications.info = info;
  }
});
