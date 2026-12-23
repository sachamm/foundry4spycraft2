// A combatant the GC keeps hidden is not named to a player on the sheet's turn strip or in the End my turn
// notices, and the agent chooser starts on a row, not on Cancel (#531 close-out gates 1 and 2).
import test from "node:test";
import assert from "node:assert/strict";
import { shownCombatantName } from "../module/rules/token-numbers.mjs";
import { notYourTurnNotice, openAgentChooser, turnEndedNotice } from "../module/apps/keybindings.mjs";

const player = { isGM: false },
  gc = { isGM: true };
const shown = { name: "Dock Watch", hidden: false, isOwner: false },
  hidden = { name: "Night Watcher", hidden: true, isOwner: false },
  ownHidden = { name: "Skylark", hidden: true, isOwner: true };

test("a hidden combatant is named to the GC and to its owner, and to nobody else", () => {
  assert.equal(shownCombatantName(shown, player), "Dock Watch");
  assert.equal(shownCombatantName(hidden, player), "");
  assert.equal(shownCombatantName(hidden, gc), "Night Watcher");
  assert.equal(shownCombatantName(ownHidden, player), "Skylark");
  assert.equal(shownCombatantName(null, player), "");
  // No user known yet (before the game is ready): nothing hidden is named.
  assert.equal(shownCombatantName(hidden, undefined), "");
});

test("End my turn never tells a player the name of a hidden combatant", () => {
  assert.match(turnEndedNotice(shown, player), /Dock Watch/);
  assert.doesNotMatch(turnEndedNotice(hidden, player), /Night Watcher/);
  assert.match(turnEndedNotice(hidden, gc), /Night Watcher/);
  assert.ok(turnEndedNotice(null, player));
  assert.match(notYourTurnNotice(shown, player), /Dock Watch/);
  assert.doesNotMatch(notYourTurnNotice(hidden, player), /Night Watcher/);
  assert.ok(notYourTurnNotice(hidden, player).length > 0);
});

test("the agent chooser marks one row for the dialog's first focus: the preferred agent, else the first", async () => {
  const a1 = { id: "a1", uuid: "Actor.a1", name: "Alpha", type: "agent", isOwner: true },
    a2 = { id: "a2", uuid: "Actor.a2", name: "Bravo", type: "agent", isOwner: true };
  const prevFoundry = globalThis.foundry;
  const contents = [];
  globalThis.foundry = {
    applications: { api: { DialogV2: { wait: async opts => (contents.push(opts.content), "cancel") } } }
  };
  const firstRow = html => {
    const marked = [...html.matchAll(/<button[^>]*data-sc2-first[^>]*>/g)];
    assert.equal(marked.length, 1, "exactly one row takes the first focus");
    return /data-actor-key="([^"]+)"/.exec(marked[0][0])[1];
  };
  try {
    await openAgentChooser({ actors: [a1, a2], combat: null, controlledTokens: [], opener: () => {} });
    assert.equal(firstRow(contents[0]), "Actor.a1");
    await openAgentChooser({
      actors: [a1, a2],
      combat: { started: true, combatant: { actor: a2 } },
      controlledTokens: [],
      opener: () => {}
    });
    assert.equal(firstRow(contents[1]), "Actor.a2");
  } finally {
    globalThis.foundry = prevFoundry;
  }
});
