// Requests a card keeps while one GC answers them are closed when that GC can no longer answer (#616).
import test from "node:test";
import assert from "node:assert/strict";

const hooks = new Map();
globalThis.Hooks = {
  on: (name, fn) => void hooks.set(name, [...(hooks.get(name) ?? []), fn]),
  once: () => {},
  off: () => {},
  callAll: (name, ...args) => void (hooks.get(name) ?? []).forEach(fn => fn(...args))
};
const notices = [];
globalThis.ui = { notifications: { info: text => notices.push(text) } };

const {
  HELD_GRACE_MS,
  closeHeldRequests,
  heldRequestEnded,
  heldRequestGcGone,
  redrawEndedMarks,
  tellHeldRequestEnded,
  whileAsking
} = await import("../module/apps/held-requests.mjs");

const NOW = 1_000_000;
/** A table: who is connected, who this client is, and the chat log. */
function table({ me, active = ["gc1", "gc2", "player"], cards = [] }) {
  const users = new Map(
    ["gc1", "gc2", "player", "other"].map(id => [id, { id, isGM: id.startsWith("gc"), active: active.includes(id) }])
  );
  // Foundry's lead GC: the connected GC whose id sorts first.
  const lead = [...users.values()].filter(user => user.isGM && user.active).sort((a, b) => a.id.localeCompare(b.id))[0];
  return { user: users.get(me), users: { get: id => users.get(id), activeGM: lead ?? null }, messages: cards };
}
function card(flags, { isAuthor = false } = {}) {
  const message = { id: `m${Math.random()}`, isAuthor, flags: { spycraft2: flags }, updates: [] };
  message.update = async change => void message.updates.push(change);
  return message;
}
const waiting = (extra = {}) => ({
  id: "r1",
  userId: "player",
  gcId: "gc1",
  state: "waiting",
  expiresAt: NOW + 60000,
  ...extra
});

test("a request stands while its GC is connected and its time has not run out", () => {
  const game = table({ me: "gc2" });
  assert.equal(heldRequestGcGone(waiting(), game), false);
  assert.equal(heldRequestEnded(waiting(), { game, now: NOW }), null);
  // Out of time, but still within the wait left to its own asker and GC.
  assert.equal(heldRequestEnded(waiting({ expiresAt: NOW - 1000 }), { game, now: NOW }), null);
  assert.equal(heldRequestEnded(waiting({ expiresAt: NOW - HELD_GRACE_MS }), { game, now: NOW }), "expired");
  // A request made before requests named their GC is judged by its time alone.
  const gone = table({ me: "gc2", active: ["gc2", "player"] });
  assert.equal(heldRequestGcGone(waiting({ gcId: undefined }), gone), false);
  assert.equal(heldRequestGcGone(waiting(), gone), true);
  assert.equal(heldRequestEnded(waiting(), { game: gone, now: NOW }), "gcLeft");
});

test("the GC who leads next closes what the GC who left was asked, and the card offers the step again", async () => {
  const critical = card({ criticalRequest: waiting() }, { isAuthor: false });
  const cover = card({ coverRequest: waiting() });
  const lowered = card({ coverRequest: waiting({ kind: "lowered" }) });
  const miss = card({ opponentCriticalAsk: { userId: "player", gcId: "gc1", expiresAt: NOW + 60000 } });
  const held = card({ criticalRequest: waiting({ gcId: "gc2" }) });
  const game = table({ me: "gc2", active: ["gc2", "player"], cards: [critical, cover, lowered, miss, held] });
  const result = await closeHeldRequests({ game, now: NOW });
  assert.equal(result.closed, 4);
  assert.equal(critical.updates[0]["flags.spycraft2.criticalRequest.state"], "failed");
  assert.equal(critical.updates[0]["flags.spycraft2.criticalRequest.endedBy"], "gcLeft");
  assert.match(critical.updates[0]["flags.spycraft2.criticalRequest.reason"], /The GC left before answering/);
  assert.equal(cover.updates[0]["flags.spycraft2.coverRequest.state"], "failed");
  // A lowered cover goes back to an ordinary Resolve, as one the GC did not allow does.
  assert.equal(lowered.updates[0]["flags.spycraft2.coverRequest.state"], "cancelled");
  assert.equal(Object.keys(miss.updates[0]).length, 1, "the critical-miss mark comes off the card");
  assert.match(Object.keys(miss.updates[0])[0], /opponentCriticalAsk/);
  // The request this GC holds itself is left alone, and its time is the next to watch.
  assert.equal(held.updates.length, 0);
  assert.equal(result.next, NOW + 60000 + HELD_GRACE_MS);
});

test("a GC who does not lead leaves the closing to the lead, except for what it held before it reloaded", async () => {
  const theirs = card({ criticalRequest: waiting({ gcId: "gone" }) });
  const mine = card({ coverRequest: waiting({ gcId: "gc2" }) });
  const mark = card({ opponentCriticalAsk: { userId: "player", gcId: "gc2", expiresAt: NOW + 60000 } });
  const game = table({ me: "gc2", cards: [theirs, mine, mark] });
  assert.equal((await closeHeldRequests({ game, now: NOW })).closed, 0);
  // Out of time while this GC is still here: the lead alone closes it, so the player is told once.
  assert.equal((await closeHeldRequests({ game, now: NOW + 60000 + HELD_GRACE_MS })).closed, 0);
  // As this GC's page starts, nothing it was asked before is still held.
  assert.equal((await closeHeldRequests({ game, now: NOW, reloaded: true })).closed, 2);
  assert.equal(theirs.updates.length, 0);
  assert.equal(mine.updates[0]["flags.spycraft2.coverRequest.state"], "failed");
  assert.equal(mark.updates.length, 1);
});

test("a player closes their own card's request only when no GC is connected", async () => {
  const own = card({ coverRequest: waiting() }, { isAuthor: true });
  const others = card({ criticalRequest: waiting() }, { isAuthor: false });
  const miss = card({ opponentCriticalAsk: { userId: "player", gcId: "gc1", expiresAt: NOW + 60000 } });
  let game = table({ me: "player", active: ["gc2", "player"], cards: [own, others, miss] });
  assert.equal((await closeHeldRequests({ game, now: NOW })).closed, 0, "the lead GC closes it");
  game = table({ me: "player", active: ["player"], cards: [own, others, miss] });
  assert.equal((await closeHeldRequests({ game, now: NOW, reloaded: true })).closed, 1);
  assert.equal(own.updates[0]["flags.spycraft2.coverRequest.state"], "failed");
  assert.equal(others.updates.length, 0);
  assert.equal(miss.updates.length, 0, "a player cannot change an NPC's card: its button is drawn again instead");
});

test("a request that ran out of time unanswered is closed as expired", async () => {
  const stale = card({ coverRequest: waiting({ expiresAt: NOW - HELD_GRACE_MS - 1 }) });
  const game = table({ me: "gc1", cards: [stale] });
  assert.equal((await closeHeldRequests({ game, now: NOW })).closed, 1);
  assert.equal(stale.updates[0]["flags.spycraft2.coverRequest.endedBy"], "expired");
  assert.match(stale.updates[0]["flags.spycraft2.coverRequest.reason"], /did not answer in time/);
});

test("a request already answered or failed is left as it is", async () => {
  const done = card({ criticalRequest: waiting({ state: "complete" }), coverRequest: waiting({ state: "failed" }) });
  const game = table({ me: "gc2", active: ["gc2"], cards: [done, card({})] });
  assert.deepEqual(await closeHeldRequests({ game, now: NOW }), { closed: 0, next: null });
});

test("the player who asked is told once the request is closed for them", async () => {
  const game = table({ me: "player" });
  const message = card({
    criticalRequest: waiting({ state: "failed", endedBy: "gcLeft" }),
    coverRequest: waiting({ userId: "other", state: "failed", endedBy: "expired" })
  });
  // A second closing for the same reason: the change carries only what differs, the new time of closing.
  const changed = {
    flags: { spycraft2: { criticalRequest: { state: "failed", endedAt: NOW }, coverRequest: { endedAt: NOW } } }
  };
  notices.length = 0;
  assert.equal(tellHeldRequestEnded(message, changed, { game }), 1, "only the player's own request");
  assert.match(notices[0], /The GC left before answering your critical request/);
  // A client still waiting on the request hears it from that wait, not a second time here.
  await whileAsking("r1", async () => assert.equal(tellHeldRequestEnded(message, changed, { game }), 0));
  assert.equal(tellHeldRequestEnded(message, changed, { game }), 1);
  // An ordinary change to the card says nothing.
  assert.equal(
    tellHeldRequestEnded(message, { flags: { spycraft2: { criticalRequest: { state: "failed" } } } }, { game }),
    0
  );
});

test("a critical-miss mark that no longer stands has its card drawn again", () => {
  const drawn = [];
  globalThis.ui.chat = { updateMessage: message => drawn.push(message) };
  const standing = card({ opponentCriticalAsk: { gcId: "gc2", expiresAt: NOW + 1000 } });
  const ranOut = card({ opponentCriticalAsk: { gcId: "gc2", expiresAt: NOW - 1 } });
  const left = card({ opponentCriticalAsk: { gcId: "gc1", expiresAt: NOW + 1000 } });
  const game = table({ me: "player", active: ["gc2", "player"], cards: [standing, ranOut, left, card({})] });
  assert.equal(redrawEndedMarks({ game, now: NOW }), 2);
  assert.deepEqual(drawn, [ranOut, left]);
  delete globalThis.ui.chat;
});

// A request's time is the server's clock, the one every client shares (#659). It counts from the launch of the
// world, so it is far from any computer's own clock and starts again near zero when the world is launched again.
const SERVER = 600_000;
const { criticalAsked } = await import("../module/rules/narration.mjs");
const { coverRequestPending } = await import("../module/rules/cover-interception.mjs");
const { HELD_AHEAD_MAX_MS, heldDeadline, heldNow } = await import("../module/rules/held-clock.mjs");

/** Run as a client whose own clock is `skew` ms off, at `server` ms on the server's clock. */
async function onClient({ skew = 0, server = SERVER, cards = [], me = "gc1", active }, work) {
  const ownClock = Date.now,
    prior = globalThis.game;
  Date.now = () => 1_800_000_000_000 + skew;
  globalThis.game = { ...table({ me, cards, ...(active ? { active } : {}) }), time: { serverTime: server } };
  try {
    return await work(globalThis.game);
  } finally {
    Date.now = ownClock;
    globalThis.game = prior;
  }
}

test("a request's time is read on the server's clock, whatever the computer's own clock says", async () => {
  for (const skew of [-135_000, 0, 135_000]) {
    const cover = card({ coverRequest: waiting({ expiresAt: SERVER + 120_000 }) });
    const critical = { criticalRequest: waiting({ expiresAt: SERVER + 300_000 }) };
    const miss = card({ opponentCriticalAsk: { userId: "player", gcId: "gc1", expiresAt: SERVER + 120_000 } });
    await onClient({ skew, cards: [cover, miss] }, async game => {
      assert.deepEqual(
        await closeHeldRequests({ game }),
        { closed: 0, next: SERVER + 120_000 + HELD_GRACE_MS },
        `a clock ${skew} ms off closes nothing early`
      );
      assert.equal(coverRequestPending(cover.flags.spycraft2), true);
      assert.equal(criticalAsked(critical), true);
      assert.equal(redrawEndedMarks({ game }), 0);
    });
    await onClient({ skew, server: SERVER + 120_000 + HELD_GRACE_MS, cards: [cover, miss] }, async game => {
      assert.equal(coverRequestPending(cover.flags.spycraft2), false);
      assert.equal(criticalAsked(critical), true, "the longer wait of a critical is still running");
      assert.equal(redrawEndedMarks({ game }), 1);
      assert.equal((await closeHeldRequests({ game })).closed, 2, `a clock ${skew} ms off closes nothing late`);
      assert.equal(cover.updates[0]["flags.spycraft2.coverRequest.endedBy"], "expired");
    });
  }
});

test("a new request's time is the server's clock plus its wait, never more than the longest wait", async () => {
  await onClient({ skew: -135_000 }, async () => {
    assert.equal(heldNow(), SERVER);
    assert.equal(heldDeadline(120_000), SERVER + 120_000);
    assert.equal(heldDeadline(3_600_000), SERVER + HELD_AHEAD_MAX_MS - HELD_GRACE_MS);
  });
});

test("a time no request of this run of the world can have has ended", async () => {
  // Kept on a card from an earlier run, when the server's clock stood higher, or from a computer's own clock.
  for (const expiresAt of [SERVER + HELD_AHEAD_MAX_MS + 1, 1_800_000_060_000]) {
    const cover = card({ coverRequest: waiting({ expiresAt }) });
    const miss = card({ opponentCriticalAsk: { userId: "player", gcId: "gc1", expiresAt } });
    await onClient({ cards: [cover, miss] }, async game => {
      assert.equal(heldRequestEnded(waiting({ expiresAt }), { game, now: SERVER }), "expired");
      assert.equal(coverRequestPending(cover.flags.spycraft2), false);
      assert.equal(criticalAsked({ criticalRequest: waiting({ expiresAt }) }), false);
      assert.equal(redrawEndedMarks({ game }), 1);
      assert.deepEqual(await closeHeldRequests({ game }), { closed: 2, next: null });
      assert.equal(cover.updates[0]["flags.spycraft2.coverRequest.endedBy"], "expired");
    });
  }
  // The longest wait there is still stands.
  const longest = waiting({ expiresAt: SERVER + HELD_AHEAD_MAX_MS });
  await onClient({}, async game => {
    assert.equal(heldRequestEnded(longest, { game, now: SERVER }), null);
    assert.equal(coverRequestPending({ coverRequest: longest }), true);
  });
});

test("until the server's time is known nothing is closed for its time, and nothing reads as asked", async () => {
  for (const time of [undefined, { serverTime: NaN }]) {
    const late = card({ coverRequest: waiting({ expiresAt: 1 }) });
    const left = card({ criticalRequest: waiting({ gcId: "gc2" }) });
    await onClient({ cards: [late, left], active: ["gc1", "player"] }, async game => {
      game.time = time;
      assert.ok(Number.isNaN(heldNow(game)), "never this computer's own clock in its place");
      assert.equal(heldRequestEnded(late.flags.spycraft2.coverRequest, { game }), null);
      assert.equal(coverRequestPending({ coverRequest: waiting({ expiresAt: 1_800_000_060_000 }) }), false);
      // A GC who left still ends a request, and the player is still told.
      assert.equal((await closeHeldRequests({ game })).closed, 1);
      assert.equal(late.updates.length, 0);
      assert.ok(left.updates[0]["flags.spycraft2.criticalRequest.endedAt"]);
    });
  }
});
