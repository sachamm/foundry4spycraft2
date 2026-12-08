import test from "node:test";
import assert from "node:assert/strict";

globalThis.game = { user: { targets: [] }, settings: { get: () => false } };
const {
  rememberChoices,
  rememberedChoices,
  choiceKey,
  skipDialog,
  quickAttackOptions,
  forgetChoices,
  quickAssumptions,
  quickTargetChanged,
  noteAttackTarget
} = await import("../module/apps/remembered-choices.mjs");

test("a dialog's choices are kept without the ones that belong to a single roll", () => {
  const actor = { uuid: "Actor.a" };
  const key = choiceKey("attack", actor, "w1");
  rememberChoices(key, {
    attackAction: "burst",
    calledShotLocation: "head",
    targetActorUuid: "Actor.t",
    targetPinnedAdjacent: true,
    distanceFeet: 30,
    aimed: true,
    braced: true,
    feintContextConfirmed: true,
    modifier: "2",
    empty: ""
  });
  // A Called Shot is declared for one attack and is not carried over either.
  assert.deepEqual(rememberedChoices(key), { attackAction: "burst" });
  forgetChoices(key);
  assert.equal(rememberedChoices(key), null);
});

test("Shift-click rolls straight away, and the player's setting swaps the two", () => {
  assert.equal(skipDialog({ shiftKey: true }), true);
  assert.equal(skipDialog({ shiftKey: false }), false);
  game.settings.get = () => true;
  assert.equal(skipDialog({ shiftKey: true }), false);
  assert.equal(skipDialog({}), true);
  game.settings.get = () => false;
});

test("a fast attack starts from the remembered choices and the one targeted token", () => {
  const actor = { uuid: "Actor.a" };
  rememberChoices(choiceKey("attack", actor, "w1"), { attackAction: "burst" });
  game.user.targets = [{ actor: { uuid: "Actor.t" } }];
  assert.deepEqual(quickAttackOptions(actor, { id: "w1" }), {
    quickEntered: { attackAction: "burst", targetActorUuid: "Actor.t" },
    quickReused: 1
  });
  assert.deepEqual(quickAttackOptions(actor, { id: "w2" }), {
    quickEntered: { attackAction: "standard", targetActorUuid: "Actor.t" },
    quickReused: 0
  });
  game.user.targets = [];
});

test("a quick roll says what it assumed, and a new target for the same weapon is reviewed first (#251)", () => {
  const actor = { uuid: "Actor.a" },
    item = { id: "w9" };
  assert.equal(
    quickAssumptions(
      { distanceFeet: 30, targetFlanked: true, firingIntoMelee: true },
      { targetName: "Guard #2", reused: 2 }
    ),
    "Quick roll: against Guard #2, 30 ft., flanked, into melee, 2 choices from your last roll."
  );
  assert.equal(quickAssumptions({}), "Quick roll.");
  assert.equal(quickTargetChanged(actor, item, "Actor.t1"), false, "a first attack has nothing to compare");
  noteAttackTarget(actor, item, "Actor.t1");
  assert.equal(quickTargetChanged(actor, item, "Actor.t1"), false, "the same target stays on the fast path");
  assert.equal(quickTargetChanged(actor, item, "Actor.t2"), true);
  assert.equal(quickTargetChanged(actor, { id: "other" }, "Actor.t2"), false, "kept per weapon");
});
