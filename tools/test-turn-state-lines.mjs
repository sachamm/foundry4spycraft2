import test from "node:test";
import assert from "node:assert/strict";

test("the Play tab says when a fight is set up on the character's scene without them (NP2-05)", async () => {
  const before = { game: globalThis.game };
  const { outsideFightLine } = await import("../module/apps/fight-presence.mjs");
  const actor = { uuid: "Actor.a", getActiveTokens: () => [{ scene: { id: "s1" } }] };
  const combat = (rows, scene = { id: "s1" }) => ({ scene, combatants: rows });
  try {
    globalThis.game = { ...before.game, user: { isGM: false }, combat: combat([{ actor: { uuid: "Actor.b" } }]) };
    assert.match(outsideFightLine(actor), /not in it: ask the GC to add you/);
    game.combat = combat([{ actor: { uuid: "Actor.a" } }]);
    assert.equal(outsideFightLine(actor), "", "already in the fight");
    game.combat = combat([{ actorId: "w1", actor: { uuid: "Scene.s1.Token.t.Actor.w1" } }]);
    assert.equal(outsideFightLine({ ...actor, id: "w1" }), "", "in the fight through an unlinked token");
    game.combat = combat([], null);
    assert.equal(outsideFightLine(actor), "", "a fight with no scene");
    game.combat = combat([], { id: "elsewhere" });
    assert.equal(outsideFightLine(actor), "", "a fight on another scene");
    game.combat = null;
    assert.equal(outsideFightLine(actor), "");
    game.combat = combat([]);
    game.user = { isGM: true };
    assert.equal(outsideFightLine(actor), "", "the GC adds tokens from the Console");
  } finally {
    globalThis.game = before.game;
  }
});

test("the attack dialog says before the roll that the acting character has no half actions left (NG1-04)", async () => {
  const before = { game: globalThis.game };
  const { spentOutLine } = await import("../module/apps/character-target.mjs");
  const actor = { uuid: "Actor.npc" };
  const acting = { actor, parent: { round: 1 }, flags: { spycraft2: { actions: { round: 1, used: 2 } } } };
  try {
    globalThis.game = { ...before.game, combat: { started: true, round: 1, combatant: acting } };
    assert.match(spentOutLine(actor), /No half actions left this turn/);
    acting.flags.spycraft2.actions.used = 1;
    assert.equal(spentOutLine(actor), "", "a half action left");
    acting.flags.spycraft2.actions.used = 2;
    assert.equal(spentOutLine({ uuid: "Actor.other" }), "", "not this character's turn");
    game.combat.started = false;
    assert.equal(spentOutLine(actor), "", "no fight running");
  } finally {
    globalThis.game = before.game;
  }
});

test("End turn leads when the turn is used up, the agent cannot act, or a readied action waits", async () => {
  const { endTurnState } = await import("../module/apps/fight-presence.mjs");
  const base = { canEndTurn: true, ownTurn: true, readyNow: false, turnUnable: false, actionsLeft: 2 };
  assert.deepEqual(endTurnState(base), { actionsOpen: true, endTurnPrimary: false });
  assert.equal(endTurnState({ ...base, actionsLeft: 0 }).endTurnPrimary, true);
  assert.deepEqual(endTurnState({ ...base, turnUnable: true }), { actionsOpen: false, endTurnPrimary: true });
  assert.equal(endTurnState({ ...base, readyNow: true }).endTurnPrimary, true);
  assert.equal(endTurnState({ ...base, canEndTurn: false, ownTurn: false }).endTurnPrimary, false);
});

test("planning every check with no answers, as the skill dialog's error-range line does, notifies nothing (B-500)", async () => {
  const { resolveSkillCheck } = await import("../module/rules/skills.mjs");
  const { SPYCRAFT: cfg } = await import("../module/config.mjs");
  const before = globalThis.ui,
    calls = [];
  const note = kind => message => calls.push([kind, message]);
  globalThis.ui = {
    notifications: { warn: note("warn"), error: note("error"), info: note("info"), notify: note("notify") }
  };
  try {
    const skillTotals = Object.fromEntries(
      Object.keys(cfg.skills).map(key => [
        key,
        { ranks: 0, cap: 4, threat: 20, totals: [{ ability: "int", total: 0 }] }
      ])
    );
    const system = { classLevels: {}, actionDice: { value: 0 }, activeFeatNames: [], skillTotals };
    let planned = 0;
    for (const [key, skill] of Object.entries(cfg.skills))
      for (const check of skill.checks ?? [])
        for (const focus of ["", "Any"]) {
          try {
            resolveSkillCheck(system, key, check, { check: check.id, method: "roll", focus, gearItem: null });
          } catch {
            // A plan that needs an answer throws; the dialog falls back to the printed range.
          }
          planned += 1;
        }
    assert.ok(planned > 100, `planned ${planned} checks`);
    assert.deepEqual(calls, []);
  } finally {
    globalThis.ui = before;
  }
});

test("every base class has one plain line for a new player; expert classes have none (NP1-01)", async () => {
  const { classRole } = await import("../module/rules/class-roles.mjs");
  const { readFile } = await import("node:fs/promises");
  const data = JSON.parse(await readFile(new URL("../src/data/classes.json", import.meta.url), "utf8"));
  const rows = Array.isArray(data) ? data : Object.values(data)[0];
  const base = rows.filter(row => !row.expert).map(row => row.name);
  assert.equal(base.length, 12);
  for (const name of base) {
    const line = classRole(name);
    assert.ok(line && line.length <= 70, `${name}: ${line}`);
  }
  for (const row of rows.filter(entry => entry.expert)) assert.equal(classRole(row.name), "");
});

test("every check whose tags name gear gets a gear mark in the skill dialog list (B-500)", async () => {
  const { gearMark } = await import("../module/rules/skill-check-order.mjs");
  const { SPYCRAFT: cfg } = await import("../module/config.mjs");
  for (const [key, skill] of Object.entries(cfg.skills))
    for (const check of skill.checks ?? [])
      assert.equal(Boolean(gearMark(check)), /\bGear\b/.test(check.tags ?? ""), `${key}.${check.id}: ${check.tags}`);
});

test("one attack leads the Play tab: the first ready weapon, and none once End turn is the main step (UX1-10)", async () => {
  const { primaryAttackId } = await import("../module/apps/fight-presence.mjs");
  const row = (id, system = {}, extra = {}) => ({ item: { id, system: { equipped: true, ...system } }, ...extra });
  const rows = [
    row("stowed", { equipped: false }),
    row("dropped", { carried: false }),
    row("jammed", {}, { attackUnavailable: "Jammed." }),
    row("erred", {}, { errorState: { label: "Error" } }),
    row("pistol"),
    row("rifle")
  ];
  assert.equal(primaryAttackId(rows), "pistol");
  assert.equal(primaryAttackId(rows, { endTurnPrimary: true }), "");
  assert.equal(primaryAttackId([row("knife", { equipped: false })]), "");
  assert.equal(primaryAttackId(undefined), "");
});
