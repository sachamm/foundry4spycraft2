import test from "node:test";
import assert from "node:assert/strict";

globalThis.game = { keybindings: { get: () => [{ key: "Enter", modifiers: ["Alt"] }] } };
const { pendingCardNotice, chatLogShown } = await import("../module/apps/pending-card-cue.mjs");
const { startupPendingCardNotice } = await import("../module/apps/pending-card-cue.mjs");

const card = (...buttons) => ({ querySelectorAll: () => buttons });
const step = (label, disabled = false) => ({ textContent: ` ${label} `, disabled });
const player = { id: "u1", isGM: false };

test("joining catches up old waiting cards once, including another author's Defense request", () => {
  const messages = [
    { id: "join-old", timestamp: 10, author: { id: "other" }, step: "Check Defense" },
    { id: "join-new", timestamp: 20, author: { id: "u1" }, step: "Roll damage…" },
    { id: "join-done", timestamp: 30, step: null },
    { id: "join-hidden", timestamp: 40, step: "Secret", visible: false }
  ];
  const read = { user: player, primaryStep: message => message.step };
  const text = startupPendingCardNotice(messages, read);
  assert.equal(
    text,
    "2 cards are waiting for you. Latest: Roll damage. Press Alt+Enter, or find them in the Chat tab."
  );
  assert.equal(startupPendingCardNotice(messages, read), null);
  assert.equal(pendingCardNotice(messages[1], card(step("Roll damage…")), { user: player }), null);
});

test("a GC joining gets a waiting-card notice too", () => {
  const text = startupPendingCardNotice([{ id: "gc-join", step: "Resolve attack" }], {
    user: { id: "gc", isGM: true },
    primaryStep: message => message.step
  });
  assert.match(text, /A card is waiting.*Resolve attack/);
});

test("startup scanning runs after preparation with the log hidden and needs no rendered cards", async t => {
  const { installPendingCardCue } = await import("../module/apps/pending-card-cue.mjs");
  const original = { game: globalThis.game, ui: globalThis.ui, Hooks: globalThis.Hooks };
  t.after(() => Object.assign(globalThis, original));
  const callbacks = {},
    notices = [];
  globalThis.Hooks = { on: (key, fn) => (callbacks[key] = fn), once: (key, fn) => (callbacks[key] = fn) };
  globalThis.game = { user: player, messages: [{ id: "prepared-join", step: "Check Defense" }] };
  globalThis.ui = { notifications: { info: text => notices.push(text) } };
  installPendingCardCue({ primaryStep: message => message.step });
  callbacks["spycraft2.ready"]();
  callbacks.userConnected(player, true);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Check Defense/);
});

test("a fresh card of the player's own that waits on a click is named once, with the key", () => {
  const message = { id: "m1", author: { id: "u1" } };
  assert.equal(
    pendingCardNotice(message, card(step("Roll damage")), { user: player }),
    "Your card is waiting for you: Roll damage. Press Alt+Enter, or find it in the Chat tab."
  );
  assert.equal(pendingCardNotice(message, card(step("Roll damage")), { user: player }), null, "a redraw says nothing");
  // The card's next step is news again.
  assert.match(pendingCardNotice(message, card(step("Apply")), { user: player }), /Apply/);
});

test("no notice for the GC, another's card, an old card, a log in view, or a card with nothing to press", () => {
  const mine = id => ({ id, author: "u1" });
  assert.equal(pendingCardNotice(mine("a"), card(step("Resolve")), { user: { id: "u1", isGM: true } }), null);
  assert.equal(pendingCardNotice({ id: "b", author: { id: "u2" } }, card(step("Resolve")), { user: player }), null);
  assert.equal(pendingCardNotice(mine("c"), card(step("Resolve")), { user: player, isFresh: false }), null);
  assert.equal(pendingCardNotice(mine("d"), card(step("Resolve")), { user: player, shown: true }), null);
  assert.equal(pendingCardNotice(mine("e"), card(step("Resolve", true)), { user: player }), null);
  assert.equal(pendingCardNotice(mine("f"), card(), { user: player }), null);
});

test("the chat log counts as shown when its sidebar tab is visible or it has its own window", () => {
  const doc = (visible, { collapsed = false, left = 1000 } = {}) => ({
    defaultView: { innerWidth: 1366 },
    querySelector: selector =>
      selector === "#chat"
        ? { checkVisibility: () => visible, getBoundingClientRect: () => ({ left, right: left + 300, width: 300 }) }
        : selector === "#sidebar.collapsed" && collapsed
          ? {}
          : null
  });
  assert.equal(chatLogShown(doc(true)), true);
  assert.equal(chatLogShown(doc(false)), false);
  // A collapsed sidebar, or a log slid off the screen, is not in view although the browser calls it visible.
  assert.equal(chatLogShown(doc(true, { collapsed: true })), false);
  assert.equal(chatLogShown(doc(true, { left: 1366 })), false);
  globalThis.ui = { chat: { popout: { rendered: true } } };
  assert.equal(chatLogShown(doc(false)), true);
  delete globalThis.ui;
});

test("renderChatMessageHTML skips layout queries for persisted cards and GM clients, and notifies on fresh player cards", async t => {
  const { installPendingCardCue } = await import("../module/apps/pending-card-cue.mjs");
  const original = { game: globalThis.game, ui: globalThis.ui, Hooks: globalThis.Hooks, document: globalThis.document };
  t.after(() => Object.assign(globalThis, original));
  const callbacks = {};
  const notices = [];
  let layoutReads = 0;
  globalThis.Hooks = {
    on: (key, fn) => {
      callbacks[key] ??= [];
      callbacks[key].push(fn);
    },
    once: () => {}
  };
  globalThis.document = {
    querySelector: () => {
      layoutReads++;
      return { checkVisibility: () => false, getBoundingClientRect: () => ({ left: 0, right: 300, width: 300 }) };
    }
  };
  globalThis.ui = { notifications: { info: text => notices.push(text) } };
  globalThis.game = { user: player, messages: [] };
  installPendingCardCue({ primaryStep: () => null });

  // 1. Persisted card on startup: skipped before scheduling or layout queries.
  for (const fn of callbacks.renderChatMessageHTML ?? []) fn({ id: "persisted-card", author: "u1" }, card(step("Go")));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(layoutReads, 0, "persisted cards on startup should not query chat layout");
  assert.equal(notices.length, 0);

  // 2. Fresh GM-authored card on a GM client: skipped before layout queries.
  const gm = { id: "gm1", isGM: true };
  globalThis.game.user = gm;
  const gmMsg = { id: "fresh-gm-card", author: gm };
  for (const fn of callbacks.createChatMessage ?? []) fn(gmMsg);
  for (const fn of callbacks.renderChatMessageHTML ?? []) fn(gmMsg, card(step("Resolve")));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(layoutReads, 0, "GM clients should not query chat layout for pending card cues");
  assert.equal(notices.length, 0);

  // 3. Positive control: fresh player-authored card with hidden chat log queries layout and notifies once.
  globalThis.game.user = player;
  const freshPlayerMsg = { id: "fresh-player-card", author: player };
  for (const fn of callbacks.createChatMessage ?? []) fn(freshPlayerMsg);
  for (const fn of callbacks.renderChatMessageHTML ?? []) fn(freshPlayerMsg, card(step("Roll damage")));
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.ok(layoutReads > 0, "fresh player card checks whether chat log is visible");
  assert.equal(notices.length, 1);
  assert.match(notices[0], /Roll damage/);
});
