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
  // One mark for a check and its rerolls.
  assert.equal(markableTurn(card({ superseded: true }), combat), null, "a replaced card hands the offer on");
  const earlier = { "ChatMessage.one": card({ actionMarked: "half" }), "ChatMessage.two": card() };
  const before = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid => earlier[uuid];
  try {
    assert.equal(markableTurn(card({ rerollOf: "ChatMessage.one" }), combat), null, "the first roll was marked");
    assert.deepEqual(markableTurn(card({ rerollOf: "ChatMessage.two" }), combat), { kind: "half", combatant });
  } finally {
    globalThis.fromUuidSync = before;
  }
});

test("the listed time and the turn reach the posted check through the roll pipeline", async () => {
  const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
  await import("../module/rolls/record-fields.mjs");
  const turn = { combatId: "f1", round: 1, combatantId: "c1" };
  const flags = rollPipeline.flags({ options: { actionTime: "1 Half Action", actionTurn: turn } });
  assert.equal(flags.actionTime, "1 Half Action");
  assert.deepEqual(flags.actionTurn, turn);
});

test("pressing marks the card and spends; a failed spend takes the mark off; the GC's Undo gives it back", async () => {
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
  const table = ({ failing = false } = {}) => {
    const combatant = {
      id: "c1",
      tokenId: "t1",
      isOwner: true,
      uuid: "Combatant.c1",
      flags: { spycraft2: {} },
      async update(change) {
        if (failing) throw new Error("The tracker could not be changed.");
        combatant.flags.spycraft2.actions = change["flags.spycraft2.actions"] ?? combatant.flags.spycraft2.actions;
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
        for (const [key, value] of Object.entries(change))
          message.flags.spycraft2[key.replace("flags.spycraft2.", "")] = value;
      }
    };
    const draw = () => {
      const content = element();
      renderSkillActionMark(message, [{ querySelector: () => content }]);
      return content.children[0];
    };
    return { combatant, message, draw };
  };
  const press = button => button.listeners.click({ preventDefault() {} });
  const used = combatant => combatant.flags.spycraft2.actions?.used ?? 0;
  try {
    const good = table();
    const offer = good.draw().children[0];
    assert.equal(offer.textContent, "Mark 1 half action spent");
    await press(offer);
    assert.equal(good.message.flags.spycraft2.actionMarked, "half");
    assert.equal(good.message.flags.spycraft2.actionMarkSpent, 1);
    assert.equal(used(good.combatant), 1);
    // A second press on a stale copy of the button spends nothing more.
    await press(offer);
    assert.equal(used(good.combatant), 1);
    // The player sees the note without an Undo; the GC gets the Undo, which gives the half action back.
    assert.equal(good.draw().children.length, 1);
    globalThis.game.user = { isGM: true };
    const done = good.draw();
    assert.equal(done.children[0].textContent, "1 half action marked spent.");
    const undo = done.children.at(-1);
    assert.equal(undo.textContent, "Undo");
    await press(undo);
    assert.equal(used(good.combatant), 0);
    assert.equal(good.message.flags.spycraft2.actionMarked, null);
    assert.equal(good.draw().children[0].textContent, "Mark 1 half action spent", "the offer is back");

    const bad = table({ failing: true });
    await press(bad.draw().children[0]);
    assert.equal(bad.message.flags.spycraft2.actionMarked, null, "the mark is taken off when the spend fails");
  } finally {
    Object.assign(globalThis, before);
  }
});
