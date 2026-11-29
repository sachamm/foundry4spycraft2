import test from "node:test";
import assert from "node:assert/strict";

globalThis.game = { keybindings: { get: () => [{ key: "Enter", modifiers: ["Alt"] }] } };
const { pendingCardNotice, chatLogShown } = await import("../module/apps/pending-card-cue.mjs");

const card = (...buttons) => ({ querySelectorAll: () => buttons });
const step = (label, disabled = false) => ({ textContent: ` ${label} `, disabled });
const player = { id: "u1", isGM: false };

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
