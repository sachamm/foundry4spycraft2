// A skill check's card offers to mark its action spent; nothing is spent without the press (ruling of 2026-12-10).
import test from "node:test";
import assert from "node:assert/strict";
import { markableTurn, skillActionKind } from "../module/apps/skill-action-mark.mjs";

test("only a listed time of one half or one full action is offered", () => {
  assert.equal(skillActionKind("1 Half Action (Take 10)"), "half");
  assert.equal(skillActionKind("1 Full Action"), "full");
  assert.equal(skillActionKind("1 Free Action"), null);
  assert.equal(skillActionKind("10 minutes"), null);
  assert.equal(skillActionKind(""), null);
});

test("the card offers the mark only on the turn the check was rolled in", () => {
  const combatant = { id: "c1", tokenId: "t1", actor: { id: "a1" } };
  const combat = { id: "f1", started: true, round: 2, combatant };
  const card = (over = {}) => ({
    speaker: { token: "t1", actor: "a1" },
    flags: {
      spycraft2: {
        checkKind: "skill",
        actionTime: "1 Half Action",
        actionTurn: { combatId: "f1", round: 2, combatantId: "c1" },
        ...over
      }
    }
  });
  assert.deepEqual(markableTurn(card(), combat), { kind: "half", combatant });
  assert.equal(markableTurn(card({ actionMarked: "half" }), combat), null, "already marked");
  assert.equal(markableTurn(card({ actionTurn: null }), combat), null, "rolled outside the roller's turn");
  assert.equal(markableTurn(card(), { ...combat, round: 3 }), null, "a later round");
  assert.equal(markableTurn(card({ actionTime: "1 Free Action" }), combat), null);
  assert.equal(markableTurn(card({ checkKind: "attack" }), combat), null);
  assert.equal(markableTurn(card(), { ...combat, started: false }), null);
  assert.equal(markableTurn({ ...card(), speaker: { token: "t2", actor: "a1" } }, combat), null, "another token");
});
