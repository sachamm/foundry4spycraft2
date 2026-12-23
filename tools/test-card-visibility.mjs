import test from "node:test";
import assert from "node:assert/strict";
import { resultHiddenFrom } from "../module/rolls/card-visibility.mjs";

const player = { id: "p1", isGM: false },
  gc = { id: "gc", isGM: true };

test("a roll's result is kept from a player when Foundry hides its content or the roll is blind", () => {
  // An open roll, and a whispered one this player may read.
  assert.equal(resultHiddenFrom({ isContentVisible: true, blind: false }, player), false);
  assert.equal(resultHiddenFrom({ isContentVisible: true, blind: false, whisper: ["p1"] }, player), false);
  // Whispered to others and not blind: a GC-only roll, or another player's self roll.
  assert.equal(resultHiddenFrom({ isContentVisible: false, blind: false, whisper: ["gc"] }, player), true);
  // A blind roll: for its roller, and for a player on its whisper list, whom Foundry's getter lets through.
  assert.equal(resultHiddenFrom({ isContentVisible: false, blind: true, whisper: ["gc"] }, player), true);
  assert.equal(resultHiddenFrom({ isContentVisible: true, blind: true, whisper: ["gc", "p1"] }, player), true);
  // A message object without the getter (an older record or a stand-in) is judged on the blind mark alone.
  assert.equal(resultHiddenFrom({ blind: false }, player), false);
  assert.equal(resultHiddenFrom({ blind: true }, player), true);
  assert.equal(resultHiddenFrom(null, player), false);
});

test("the GC follows Foundry's answer: a blind roll sent to the GC is open, a self roll not sent to the GC is not", () => {
  assert.equal(resultHiddenFrom({ isContentVisible: true, blind: true, whisper: ["gc"] }, gc), false);
  assert.equal(resultHiddenFrom({ isContentVisible: false, blind: false, whisper: ["p1"] }, gc), true);
});

test("the viewer defaults to the current user", () => {
  const before = globalThis.game;
  try {
    globalThis.game = { user: player };
    assert.equal(resultHiddenFrom({ isContentVisible: false }), true);
    globalThis.game = { user: gc };
    assert.equal(resultHiddenFrom({ isContentVisible: true, blind: true }), false);
  } finally {
    globalThis.game = before;
  }
});
