// The turn guards shared by the agent sheet and the shortcuts (#531 P5): which combatant a sheet speaks for, the
// second press before End turn gives up half actions, and the stamp a combat dialog is checked against.
import test from "node:test";
import assert from "node:assert/strict";
import {
  END_TURN_GUARD_MS,
  clearEndTurnGuard,
  combatStamp,
  endTurnArmed,
  halfActionsOpen,
  pressEndTurn,
  resolveCombatant,
  staleStampReason
} from "../module/apps/turn-guard.mjs";
import { escapeHTML } from "./lib/fake-foundry.mjs";

const fight = (id, rows, { started = true, round = 1, turn = 0, scene = "s1" } = {}) => {
  const combat = { id, started, round, turn, scene: { id: scene }, combatants: rows, combatant: rows[turn] ?? null };
  combat.combatants.get = key => rows.find(row => row.id === key);
  for (const row of rows) row.parent = combat;
  return combat;
};
const row = (id, actor, extra = {}) => ({ id, actor, tokenId: `t-${id}`, flags: {}, ...extra });

test("a sheet's combatant: own token, then the acting one, then the fight in view, then another fight", () => {
  const agent = { uuid: "Actor.a" },
    other = { uuid: "Actor.b" };
  const mineHere = row("c1", agent),
    theirs = row("c2", other),
    active = fight("f1", [theirs, mineHere]);
  assert.equal(resolveCombatant(agent, { active, combats: [active] }), mineHere);
  // The acting combatant wins over an earlier row of the same character.
  const second = row("c3", agent),
    twice = fight("f2", [row("c0", agent), second], { turn: 1 });
  assert.equal(resolveCombatant(agent, { active: twice, combats: [twice] }), second);
  // Not in the fight in view: the one in another running fight.
  const elsewhere = fight("f3", [row("c4", agent)]),
    without = fight("f4", [row("c5", other)]);
  assert.equal(resolveCombatant(agent, { active: without, combats: [without, elsewhere] }), elsewhere.combatants[0]);
  // A fight not yet begun is passed over unless asked for.
  const waiting = fight("f5", [row("c6", agent)], { started: false });
  assert.equal(resolveCombatant(agent, { active: waiting, combats: [waiting] }), null);
  assert.equal(resolveCombatant(agent, { active: waiting, combats: [waiting], started: false }), waiting.combatants[0]);
  // The token's own combatant comes first of all.
  const own = row("c7", agent);
  own.parent = active;
  assert.equal(resolveCombatant(agent, { token: { id: "t-x", combatant: own }, active, combats: [active] }), own);
  assert.equal(resolveCombatant(null, { active }), null);
});

test("the world actor's sheet never takes an unlinked copy's combatant, nor one copy a sibling's", () => {
  const world = { uuid: "Actor.w", id: "w" },
    copyA = { uuid: "Scene.s1.Token.tA.Actor.w", id: "w" },
    copyB = { uuid: "Scene.s1.Token.tB.Actor.w", id: "w" };
  const rowA = row("ca", copyA, { tokenId: "tA", actorId: "w" }),
    rowB = row("cb", copyB, { tokenId: "tB", actorId: "w" }),
    active = fight("f1", [rowA, rowB]);
  assert.equal(resolveCombatant(world, { active, combats: [active] }), null, "a raw actor id is never matched");
  const tokenB = { id: "tB", parent: { id: "s1" }, actorLink: false, combatant: null };
  assert.equal(resolveCombatant(copyB, { token: tokenB, active, combats: [active] }), rowB);
  const tokenC = { id: "tC", parent: { id: "s1" }, actorLink: false, combatant: null };
  assert.equal(
    resolveCombatant({ uuid: "Scene.s1.Token.tC.Actor.w" }, { token: tokenC, active, combats: [active] }),
    null
  );
  // A linked token shares its actor: the sheet opened from one token finds the combatant made from another.
  const linkedRow = row("cl", world, { tokenId: "t1" }),
    linkedFight = fight("f2", [linkedRow]);
  const linked = { id: "t2", parent: { id: "s1" }, actorLink: true, combatant: null };
  assert.equal(resolveCombatant(world, { token: linked, active: linkedFight, combats: [linkedFight] }), linkedRow);
});

test("End turn asks for a second press within 12 seconds when half actions are unspent", () => {
  clearEndTurnGuard();
  const acting = row("c1", { uuid: "Actor.a" }),
    combat = fight("f1", [acting]);
  assert.equal(halfActionsOpen(acting), 2);
  const first = pressEndTurn(combat, acting, { now: 1000 });
  assert.deepEqual([first.proceed, first.armedNow, first.left], [false, true, 2]);
  assert.match(first.label, /Give up 2 half actions & end turn/);
  assert.equal(endTurnArmed(combat, acting, 2, 1000 + END_TURN_GUARD_MS - 1), true);
  assert.equal(pressEndTurn(combat, acting, { now: 5000 }).proceed, true, "the second press ends the turn");
  assert.equal(endTurnArmed(combat, acting, 2, 5001), false, "and the guard is spent");
  // The answer stands for a press that follows another warning on the same turn, then runs out.
  assert.equal(pressEndTurn(combat, acting, { now: 6000 }).proceed, true, "not asked again right after");
  assert.equal(pressEndTurn(combat, acting, { now: 5000 + END_TURN_GUARD_MS + 1 }).proceed, false);
  clearEndTurnGuard();
  // Too late: the offer ran out, so the press arms again.
  pressEndTurn(combat, acting, { now: 10000 });
  assert.equal(pressEndTurn(combat, acting, { now: 10000 + END_TURN_GUARD_MS + 1 }).proceed, false);
  // Spending a half action in between changes the key: the press arms afresh with the new count.
  clearEndTurnGuard();
  pressEndTurn(combat, acting, { now: 20000 });
  acting.flags = { spycraft2: { actions: { round: 1, used: 1 } } };
  const again = pressEndTurn(combat, acting, { now: 20500 });
  assert.deepEqual([again.proceed, again.left], [false, 1]);
  assert.match(again.label, /Give up 1 half action & end turn/);
  // Getting the half action back does not bring the first offer back to life.
  acting.flags = { spycraft2: { actions: { round: 1, used: 0 } } };
  assert.equal(pressEndTurn(combat, acting, { now: 20600 }).proceed, false, "the older offer was withdrawn");
  // The turn or round moving on does the same.
  combat.turn = 1;
  assert.equal(pressEndTurn(combat, acting, { now: 21000 }).proceed, false);
});

test("End turn goes straight through with nothing left, a readied action to finish, or no way to act", () => {
  clearEndTurnGuard();
  const acting = row("c1", { uuid: "Actor.a" }, { flags: { spycraft2: { actions: { round: 1, used: 2 } } } }),
    combat = fight("f1", [acting]);
  assert.equal(pressEndTurn(combat, acting, { now: 1 }).proceed, true);
  acting.flags.spycraft2.actions.used = 0;
  assert.equal(pressEndTurn(combat, acting, { now: 1, bypass: true }).proceed, true);
  // A Press buys a third half action, which the count on the button includes.
  acting.flags.spycraft2.fluid = { pressed: true, round: 1 };
  assert.equal(pressEndTurn(combat, acting, { now: 1 }).left, 3);
  // A record left from an earlier round counts as nothing spent.
  acting.flags.spycraft2 = { actions: { round: 0, used: 2 } };
  assert.equal(halfActionsOpen(acting), 2);
});

test("a combat dialog is stamped when it opens and held when the fight has moved on", () => {
  const actor = { uuid: "Actor.a" },
    acting = row("c1", actor),
    combat = fight("f1", [acting]),
    combats = { get: id => (id === combat.id ? combat : undefined) };
  const stamp = combatStamp(actor, acting);
  assert.deepEqual(stamp, {
    combatId: "f1",
    combatantId: "c1",
    round: 1,
    turn: 0,
    actingId: "c1",
    halfActionsLeft: 2,
    actorUuid: "Actor.a"
  });
  assert.equal(staleStampReason(stamp, { combats }), "");
  acting.flags = { spycraft2: { actions: { round: 1, used: 1 } } };
  assert.match(staleStampReason(stamp, { combats }), /half actions left this turn changed/);
  acting.flags = {};
  combat.turn = 1;
  assert.match(staleStampReason(stamp, { combats }), /turn moved on/);
  combat.turn = 0;
  combat.round = 2;
  assert.match(staleStampReason(stamp, { combats }), /turn moved on/);
  // A reordered tracker: the same turn number, another combatant acting.
  combat.round = 1;
  combat.combatant = row("c2", { uuid: "Actor.b" });
  assert.match(staleStampReason(stamp, { combats }), /turn moved on/);
  combat.combatant = acting;
  combat.round = 1;
  combat.combatants.get = () => undefined;
  assert.match(staleStampReason(stamp, { combats }), /left the fight/);
  combat.combatants.get = () => ({ ...acting, actor: { uuid: "Actor.other" } });
  assert.match(staleStampReason(stamp, { combats }), /left the fight/);
  combat.started = false;
  assert.match(staleStampReason(stamp, { combats }), /fight ended/);
  assert.match(staleStampReason(stamp, { combats: { get: () => undefined } }), /fight ended/);
  // Outside a running fight there is no stamp, and nothing to go stale.
  assert.equal(combatStamp(actor, null), null);
  assert.equal(combatStamp(actor, { ...acting, parent: { ...combat, started: false } }), null);
  assert.equal(staleStampReason(null, { combats }), "");
});

test("an offline Defense report is said again only when it differs from the newest one for that attack", async () => {
  const before = {
    game: globalThis.game,
    ChatMessage: globalThis.ChatMessage,
    foundry: globalThis.foundry,
    ui: globalThis.ui
  };
  try {
    const messages = [];
    globalThis.game = { user: { id: "p1", isGM: false }, users: { activeGM: null }, messages };
    globalThis.foundry = { ...before.foundry, utils: { ...before.foundry?.utils, escapeHTML } };
    globalThis.ui = { notifications: { info() {}, warn() {} } };
    globalThis.ChatMessage = {
      getSpeaker: () => ({}),
      create: async data => void messages.push(data)
    };
    const { reportIncomingDefense } = await import("../module/apps/target-response.mjs");
    const attack = { id: "m1", uuid: "ChatMessage.m1", flags: { spycraft2: {} } },
      target = { uuid: "Actor.a", name: "Agent" };
    const totals = () => messages.map(entry => entry.flags.spycraft2.defenseReport.total);
    for (const total of [18, 18, 20, 18, 18]) await reportIncomingDefense(attack, target, { total }, { evidence: "" });
    assert.deepEqual(totals(), [18, 20, 18], "a repeat is not said twice; a corrected answer put back is");
    // Another character's report for the same attack is its own.
    await reportIncomingDefense(attack, { uuid: "Actor.b", name: "Other" }, { total: 18 }, { evidence: "" });
    assert.equal(messages.length, 4);
  } finally {
    Object.assign(globalThis, before);
  }
});

test("Roll Initiative for an unlinked token never takes a same-id token's combatant on another scene", async () => {
  const { initiativeCombatants } = await import("../module/apps/sheet-initiative.mjs");
  const token = { id: "tok", actorLink: false, parent: { id: "s1" } },
    actor = { uuid: "Scene.s1.Token.tok.Actor.x" };
  const here = { id: "c1", tokenId: "tok", sceneId: "s1" },
    there = { id: "c2", tokenId: "tok", sceneId: "s2" };
  assert.deepEqual(initiativeCombatants(actor, { scene: { id: "s2" }, combatants: [there] }, token), []);
  assert.deepEqual(initiativeCombatants(actor, { scene: { id: "s1" }, combatants: [here, there] }, token), [here]);
  // A fight not tied to a scene names the scene on each combatant.
  assert.deepEqual(initiativeCombatants(actor, { scene: null, combatants: [there, here] }, token), [here]);
});

test("a damage card's target sheet is found for a redraw, and nothing else is", async () => {
  const before = { game: globalThis.game };
  try {
    globalThis.game = { user: { id: "p1", isGM: false }, users: { activeGM: null }, messages: [] };
    const { damageTargetSheet } = await import("../module/apps/target-response.mjs");
    const sheet = { rendered: true },
      damage = { flags: { spycraft2: { checkKind: "damage" } } };
    assert.equal(
      damageTargetSheet(damage, () => ({ sheet })),
      sheet
    );
    assert.equal(
      damageTargetSheet(damage, () => ({ sheet: { rendered: false } })),
      null,
      "a closed sheet is left"
    );
    assert.equal(
      damageTargetSheet(damage, () => null),
      null
    );
    assert.equal(
      damageTargetSheet({ flags: { spycraft2: { checkKind: "attack" } } }, () => ({ sheet })),
      null
    );
    assert.equal(
      damageTargetSheet(null, () => ({ sheet })),
      null
    );
    assert.equal(
      damageTargetSheet(damage, () => {
        throw new Error("gone");
      }),
      null
    );
  } finally {
    Object.assign(globalThis, before);
  }
});
