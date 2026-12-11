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

test("pressing the button marks the card and spends; a failed spend takes the mark off again", async () => {
  const { renderSkillActionMark } = await import("../module/apps/skill-action-mark.mjs");
  const before = {
    document: globalThis.document,
    game: globalThis.game,
    ui: globalThis.ui,
    HTMLElement: globalThis.HTMLElement
  };
  globalThis.HTMLElement = class {};
  const element = () => {
    const node = {
      dataset: {},
      children: [],
      listeners: {},
      append: (...kids) => node.children.push(...kids),
      addEventListener: (name, fn) => (node.listeners[name] = fn),
      querySelector: () => null
    };
    return node;
  };
  globalThis.document = { createElement: element };
  globalThis.ui = { notifications: { warn() {}, info() {}, error() {} } };
  const run = async ({ failing }) => {
    const updates = [];
    let actions = { used: 0, sources: [] };
    const combatant = {
      id: "c1",
      tokenId: "t1",
      isOwner: true,
      uuid: "Combatant.c1",
      flags: { spycraft2: {} },
      getFlag: () => actions,
      async update(change) {
        if (failing) throw new Error("The tracker could not be changed.");
        actions = change["flags.spycraft2.actions"] ?? actions;
      }
    };
    combatant.actor = { id: "a1", uuid: "Actor.a1" };
    const combat = { id: "f1", started: true, round: 1, combatant, combatants: [combatant] };
    combatant.parent = combat;
    combatant.actor.participatingCombat = combat;
    globalThis.game = { combat, user: { isGM: false }, settings: { get: () => false } };
    const message = {
      isAuthor: true,
      speaker: { token: "t1", actor: "a1" },
      flags: {
        spycraft2: {
          checkKind: "skill",
          actionTime: "1 Half Action",
          actionTurn: { combatId: "f1", round: 1, combatantId: "c1" }
        }
      },
      async update(change) {
        updates.push(change["flags.spycraft2.actionMarked"]);
        message.flags.spycraft2.actionMarked = change["flags.spycraft2.actionMarked"];
      }
    };
    const content = element();
    renderSkillActionMark(message, [{ querySelector: () => content }]);
    const button = content.children[0].children[0];
    assert.equal(button.textContent, "Mark 1 half action spent");
    await button.listeners.click({ preventDefault() {} });
    return { updates, message };
  };
  try {
    const good = await run({ failing: false });
    assert.deepEqual(good.updates, ["half"]);
    const bad = await run({ failing: true });
    assert.deepEqual(bad.updates, ["half", null], "the mark is taken off when the spend fails");
    assert.equal(bad.message.flags.spycraft2.actionMarked, null);
  } finally {
    Object.assign(globalThis, before);
  }
});
