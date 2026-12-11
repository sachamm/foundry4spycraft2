// Fixes from the second live UI/UX council review (2026-11-22).
import test from "node:test";
import assert from "node:assert/strict";
import { recordedAttackDistance } from "../module/rules/cqb.mjs";
import {
  agentTokenDefaults,
  equipsAsFirstWeapon,
  npcTokenDefaults,
  poollessNpcBars
} from "../module/rules/creation-defaults.mjs";
import { buildCreationTrack, buildSetupGuide } from "../module/sheets/agent-ux.mjs";
import { prerequisitesUseSkills } from "../module/rules/prerequisites.mjs";
import { orderSkillChecks, needsGear, gearMark } from "../module/rules/skill-check-order.mjs";
import { combatMovementPlan } from "../module/rules/combat-movement.mjs";
import { quickAttackHasTarget } from "../module/apps/remembered-choices.mjs";
import { attackResolutionNote } from "../module/rules/damage-application.mjs";
import { rememberedPlacement, rememberSheetPlacement } from "../module/sheets/sheet-placement.mjs";
import { createEnvironment, SYSTEM_PATH } from "./lib/hbs-harness.mjs";

/** The skill dialog's options as they render, from the real template. */
const renderSkillOptions = context =>
  createEnvironment().render(`${SYSTEM_PATH}templates/rolls/skill-options.hbs`, context);

test("a damage roll reuses the distance its attack card recorded", () => {
  assert.equal(recordedAttackDistance({ attackContext: { distanceFeet: 25 } }), 25);
  assert.equal(recordedAttackDistance({ attackContext: { distanceFeet: null }, cqbRange: { distanceFeet: 20 } }), 20);
  assert.equal(recordedAttackDistance({ attackContext: { distanceFeet: "40" } }), 40);
  assert.equal(recordedAttackDistance({ attackContext: { distanceFeet: 0 } }), 0, "adjacent is a distance too");
  assert.equal(recordedAttackDistance({ attackContext: { distanceFeet: -5 } }), null);
  assert.equal(recordedAttackDistance({ attackContext: {} }), null);
  assert.equal(recordedAttackDistance(null), null);
});

test("flat-footed ends as a combatant's turn begins, except in a surprise round its side lost", async () => {
  const hooks = {};
  globalThis.Hooks = { on: (name, fn) => (hooks[name] ??= []).push(fn), once() {} };
  globalThis.foundry = { utils: { escapeHTML: String, randomID: () => "id" } };
  globalThis.ui = { notifications: { warn() {}, info() {} }, combat: null };
  const notes = [],
    creations = [];
  globalThis.ChatMessage = {
    create: async data => {
      notes.push(data);
      return data;
    }
  };
  const gm = { id: "gm", isGM: true };
  const settings = { fluidInitiative: false, startFlatFooted: true };
  globalThis.game = {
    user: gm,
    users: Object.assign([gm], { activeGM: gm }),
    settings: { get: (_scope, key) => settings[key] },
    i18n: { localize: String }
  };
  const { installFluidInitiativeHooks, flatFootedEndsOnTurn } = await import("../module/apps/gc/combat.mjs");
  assert.equal(flatFootedEndsOnTurn({ round: 1 }, { playerSide: true }), true);
  const surprise = { round: 1, surprise: { winners: ["opponents"], round: 1 } };
  assert.equal(flatFootedEndsOnTurn(surprise, { playerSide: true }), false);
  assert.equal(flatFootedEndsOnTurn(surprise, { playerSide: false }), true);
  assert.equal(flatFootedEndsOnTurn({ ...surprise, round: 2 }, { playerSide: true }), true);

  installFluidInitiativeHooks();
  globalThis.CONFIG = { statusEffects: [{ id: "flat-footed", name: "Flat-footed", img: "" }] };
  let n = 0;
  const actor = name => ({
    name,
    hasPlayerOwner: true,
    effects: [],
    get statuses() {
      return new Set(this.effects.flatMap(e => [...e.statuses]));
    },
    async createEmbeddedDocuments(_type, rows, options) {
      creations.push(options);
      const made = rows.map(row => ({
        ...row,
        id: `e${++n}`,
        statuses: new Set(row.statuses),
        changes: [],
        toObject() {
          return { _id: this.id, changes: [] };
        }
      }));
      this.effects.push(...made);
      return made;
    },
    async deleteEmbeddedDocuments(_type, ids) {
      this.effects = this.effects.filter(e => !ids.includes(e.id));
    }
  });
  const a = { id: "a", actor: actor("A") },
    b = { id: "b", actor: actor("B") };
  const fight = {
    started: true,
    round: 1,
    turn: 0,
    flags: {},
    combatants: [a, b],
    turns: [a, b],
    get combatant() {
      return this.turns[this.turn];
    }
  };
  // The start is read from the combat's own update, so the lead GM marks a fight another GM began.
  assert.equal(hooks.combatStart, undefined);
  for (const fn of hooks.updateCombat) await fn(fight, { round: 1, turn: 0 }, { direction: 1 });
  assert.ok(!a.actor.statuses.has("flat-footed"), "A acts first and is no longer flat-footed");
  assert.ok(b.actor.statuses.has("flat-footed"), "B has not acted yet");
  assert.equal(notes.filter(note => note.flags?.spycraft2?.combatStartNotice).length, 1);
  assert.ok(creations.every(options => options.animate === false && options.spycraft2QuietStatus));
  fight.turn = 1;
  for (const fn of hooks.updateCombat) await fn(fight, { turn: 1 }, { direction: 1 });
  assert.ok(!b.actor.statuses.has("flat-footed"));
});

test("a new agent's token is friendly, linked and sighted unless its creator chose otherwise", () => {
  const shown = { displayBars: 40, displayName: 30, bar1: { attribute: "vitality" }, bar2: { attribute: "wounds" } };
  assert.deepEqual(agentTokenDefaults({}), { sight: { enabled: true }, actorLink: true, disposition: 1, ...shown });
  assert.deepEqual(agentTokenDefaults({ disposition: -1, actorLink: false }), { sight: { enabled: true }, ...shown });
  assert.equal(
    agentTokenDefaults({
      sight: { enabled: false },
      actorLink: false,
      disposition: 0,
      displayBars: 0,
      displayName: 0,
      bar1: { attribute: null },
      bar2: { attribute: null }
    }),
    null
  );
});

test("an agent's first weapon arrives equipped; later ones do not", () => {
  const weapon = { type: "weapon", system: { equipped: false } };
  assert.equal(equipsAsFirstWeapon(weapon, []), true);
  assert.equal(equipsAsFirstWeapon(weapon, [{ type: "weapon", system: { equipped: false } }]), true);
  assert.equal(equipsAsFirstWeapon(weapon, [{ type: "weapon", system: { equipped: true } }]), false);
  assert.equal(equipsAsFirstWeapon({ type: "gear", system: {} }, []), false);
});

test("a blank sheet starts at attributes in both the track and the next-step button", () => {
  const blank = [
    { order: 1, always: true, tab: "main", browse: { type: "origin", originType: "talent" }, text: "Choose a talent." },
    {
      order: 2,
      always: true,
      tab: "main",
      browse: { type: "origin", originType: "specialty" },
      text: "Choose a specialty."
    },
    { order: 10, always: true, tab: "main", text: "36 attribute points left to spend." }
  ];
  const track = buildCreationTrack(blank);
  assert.equal(track.steps.find(step => step.start).key, "attributes");
  assert.equal(track.steps.find(step => step.key === "origin").count, 2);
  assert.equal(buildSetupGuide(blank).next.text, "36 attribute points left to spend.");
});

test("an overspent budget holds the guidance on its step and marks the step as over", () => {
  const tasks = [
    {
      order: 29,
      always: true,
      error: true,
      tab: "skills",
      skillLevel: 1,
      text: "Level 1 skill points overspent by 2."
    },
    { order: 40, tab: "feats", weight: 2, text: "2 feat slots open (any tree)." },
    { order: 41, tab: "feats", weight: 1, text: "Bonus feat slots open: 1 Covert." }
  ];
  const track = buildCreationTrack(tasks);
  const skills = track.steps.find(step => step.key === "skills");
  assert.equal(skills.start, true);
  assert.equal(skills.error, true);
  assert.equal(buildSetupGuide(tasks).next.error, true);
  // The feats badge counts open slots, not reminder lines.
  assert.equal(track.steps.find(step => step.key === "feats").count, 3);
});

test("weapon proficiency picks belong to the class step", () => {
  const track = buildCreationTrack([{ order: 50, tab: "training", text: "6 weapon proficiency picks left." }]);
  assert.equal(track.steps.find(step => step.start).key, "class");
});

test("only prerequisites that read skill ranks are blocked by a broken skill history", () => {
  assert.equal(prerequisitesUseSkills({ type: "ability", key: "con", min: 13 }), false);
  assert.equal(
    prerequisitesUseSkills({
      type: "all",
      of: [
        { type: "feat", name: "X" },
        { type: "skill", key: "athletics", min: 4 }
      ]
    }),
    true
  );
  assert.equal(prerequisitesUseSkills({ type: "any", of: [{ type: "keySkill", min: 6 }] }), true);
  assert.equal(prerequisitesUseSkills(null), false);
});

test("a skill's open checks are offered before secret, passive and gear-only ones", () => {
  const checks = [
    { id: "bind", mode: "Secret", tags: "Gear Only (Bindings)" },
    { id: "climb", mode: "Active", tags: "Gear (Climbing Kit)" },
    { id: "awareness", mode: "Passive", tags: "" },
    { id: "ambush", mode: "Secret", tags: "" },
    { id: "escape", mode: "Active", tags: "" }
  ];
  assert.deepEqual(
    orderSkillChecks(checks).map(c => c.id),
    ["climb", "escape", "awareness", "ambush", "bind"]
  );
  assert.equal(needsGear(checks[0]), true);
  assert.equal(needsGear(checks[1]), false, "optional gear is not a requirement");
  // Every check that asks the gear question is marked in the list, with its kit (UX3-05, XP9-05).
  assert.deepEqual(gearMark(checks[0]), { only: true, kit: "Bindings" });
  assert.deepEqual(gearMark(checks[1]), { only: false, kit: "Climbing Kit" });
  assert.deepEqual(gearMark({ tags: "Gear Only (Per Sport)" }), { only: true, kit: "" });
  assert.equal(gearMark(checks[2]), null);
});

test("movement needs no GC route confirmation, standing still or moving", () => {
  const system = {
    activeFeatNames: [],
    speed: 30,
    canRun: true,
    abilities: { dex: { value: 14, mod: 2 } },
    conditionContext: {},
    postureMovement: { standardMove: true }
  };
  const still = combatMovementPlan(system, { action: "totalDefense", distanceFeet: 0 });
  assert.equal(still.distanceFeet, 0);
  assert.equal(combatMovementPlan(system, { action: "totalDefense", distanceFeet: 10 }).distanceFeet, 10);
});

test("a quick attack rolls at once only with one target that is not the attacker", () => {
  const me = { uuid: "Actor.me" },
    foe = { actor: { uuid: "Actor.foe" } };
  assert.equal(quickAttackHasTarget(me, [foe]), true);
  assert.equal(quickAttackHasTarget(me, []), false);
  assert.equal(quickAttackHasTarget(me, [foe, { actor: { uuid: "Actor.b" } }]), false);
  assert.equal(quickAttackHasTarget(me, [{ actor: me }]), false);
});

test("an action from the sheet marks its time on the acting character's own turn only", async () => {
  const notices = [];
  globalThis.ui = { notifications: { warn: m => notices.push(m), info() {} }, combat: null };
  const { markActionSpent, costsAction } = await import("../module/apps/gc/combat.mjs");
  const actor = { uuid: "Actor.a" };
  const combatant = {
    name: "Vector",
    actor,
    isOwner: true,
    flags: {},
    update(data) {
      this.flags = { spycraft2: { actions: data["flags.spycraft2.actions"] } };
      return this;
    }
  };
  const combat = { started: true, round: 2, combatant, combatants: [combatant] };
  combatant.parent = combat;
  actor.participatingCombat = combat;
  assert.equal((await markActionSpent(actor, "half")).left, 1);
  assert.equal(combatant.flags.spycraft2.actions.used, 1);
  // A full action with one half left is too much: the player is told and the turn reads as used up.
  assert.equal(await markActionSpent(actor, "full"), null);
  assert.equal(combatant.flags.spycraft2.actions.used, 2);
  combatant.flags.spycraft2.actions.used = 1;
  assert.match(notices[0], /Vector had 1 half action/);
  // Someone else's turn: nothing is marked.
  combat.combatant = { actor: { uuid: "Actor.other" } };
  assert.equal(await markActionSpent(actor, "half"), null);
  combat.combatant = combatant;
  // The wrapper spends only when the action went through.
  let rendered = 0;
  const sheet = { actor, render: () => rendered++ };
  await costsAction("half", () => false).call(sheet);
  assert.equal(combatant.flags.spycraft2.actions.used, 1);
  await costsAction("half", () => ({ ok: true })).call(sheet);
  assert.equal(combatant.flags.spycraft2.actions.used, 2);
  assert.equal(rendered, 1);
});

test("an attack's time comes from what was declared: fire actions, Pummel and untrained Disarm take the turn", async () => {
  const { attackActionCost } = await import("../module/rules/combat-actions.mjs");
  const card = attackContext => ({ flags: { spycraft2: { attackContext } } });
  assert.equal(attackActionCost(card({ fireAction: null })), "half");
  assert.equal(attackActionCost(card({ fireAction: { action: "burst" } })), "half");
  assert.equal(attackActionCost(card({ fireAction: { action: "autofire" } })), "full");
  assert.equal(attackActionCost(card({ fireAction: { action: "strafe" } })), "full");
  assert.equal(attackActionCost({ fireAction: "coverFire", save: null }), "full");
  assert.equal(attackActionCost({ fireAction: "suppressiveFire" }), "full");
  assert.equal(attackActionCost(card({ pummel: { blocked: false } })), "full");
  assert.equal(attackActionCost(card({ disarm: { active: true, fullAction: true } })), "full");
  assert.equal(attackActionCost(card({ disarm: { active: true, fullAction: false } })), "half");
  assert.equal(attackActionCost(true), "half");
});

test("Begin combat names whoever has no Initiative and can roll for NPCs first", async () => {
  const { unrolledCombatants, confirmInitiativeBeforeStart } = await import("../module/apps/gc/combat.mjs");
  const pc = {
    id: "pc",
    name: "Vector",
    hasPlayerOwner: true,
    initiative: null,
    players: [{ id: "u1", active: true }]
  };
  const npc = { id: "npc", name: "Guard", hasPlayerOwner: false, initiative: null };
  const down = { id: "down", name: "Thug", isDefeated: true, initiative: null };
  const rolled = { id: "r", name: "Inez", hasPlayerOwner: true, initiative: 18 };
  const whispers = [];
  const combat = {
    combatants: [pc, npc, down, rolled],
    async rollInitiative(ids) {
      for (const id of ids) this.combatants.find(c => c.id === id).initiative = 12;
    }
  };
  assert.deepEqual(
    unrolledCombatants(combat).map(c => c.id),
    ["pc", "npc"]
  );
  globalThis.game = { ...globalThis.game, user: { isGM: true } };
  globalThis.ChatMessage = { create: data => whispers.push(data) };
  let asked;
  const asks = [];
  globalThis.foundry = {
    ...globalThis.foundry,
    applications: { api: { DialogV2: { wait: async options => (asks.push((asked = options)), "roll") } } }
  };
  globalThis.ui = { notifications: { info() {}, warn() {} } };
  assert.equal(await confirmInitiativeBeforeStart(combat), false, "players are reminded before it begins");
  assert.match(asks[0].content, /Vector, Guard/);
  assert.equal(npc.initiative, 12);
  assert.deepEqual(whispers[0].whisper, ["u1"]);
  assert.equal(asks[0].buttons[0].label, "Roll for Guard");
  assert.match(asks[0].content, /No player here to roll for: Guard\./);
  assert.equal(asks.length, 2, "with players still to roll the GC is asked again after the roll");
  assert.equal(await confirmInitiativeBeforeStart(combat), false);
  assert.equal(
    asked.buttons.some(button => button.action === "roll"),
    false,
    "rolled NPCs are never offered another roll"
  );
  assert.equal(asked.buttons.find(button => button.default).action, "remind");
  pc.initiative = 15;
  assert.equal(await confirmInitiativeBeforeStart(combat), true, "nothing to ask once everyone has rolled");
  // An agent whose player is not connected is rolled for by the GC too (UX4-06).
  const away = {
    id: "away",
    name: "Latch",
    hasPlayerOwner: true,
    initiative: null,
    players: [{ id: "u2", active: false }]
  };
  combat.combatants.push(away);
  asks.length = 0;
  assert.equal(await confirmInitiativeBeforeStart(combat), true);
  assert.equal(asks[0].buttons[0].label, "Roll for Latch");
  assert.equal(away.initiative, 12);
});

test("cover chosen at Resolve raises the Defense and a miss it alone caused hits the cover", async () => {
  const { coverOnResolution } = await import("../module/apps/damage-application.mjs");
  assert.equal(coverOnResolution("0"), null);
  assert.deepEqual(coverOnResolution("2"), { grade: 2, label: "One-half (1/2)", bonus: 4 });
  assert.deepEqual(
    coverOnResolution("4"),
    { grade: 4, label: "Total", bonus: 8 },
    "total cover uses mandatory interception and penetration"
  );
  assert.equal(coverOnResolution("5"), null);
  // Resolving again without cover clears the earlier cover, since updates merge.
  const again = { attackResolution: { hit: false, margin: -1, defense: 14, cover: null, hitsCover: false } };
  assert.equal(attackResolutionNote(again), "Against Defense 14: a miss by 1.");
  const note = attackResolutionNote({
    attackResolution: {
      targetName: "Anton",
      defense: 17,
      hit: false,
      margin: -2,
      cover: { grade: 2, label: "One-half (1/2)", bonus: 4 },
      hitsCover: true
    }
  });
  assert.match(note, /Defense 17 \(with One-half \(1\/2\) cover, \+4\)/);
  assert.match(note, /the cover takes the shot/);
});

test("the Initiative reminder rolls only its owned unrolled combatant and a repeated press cannot reroll it", async () => {
  const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
  await import("../module/apps/gc/combat.mjs");
  const before = globalThis.game;
  const actor = { uuid: "Actor.reminder", isOwner: true, system: {} };
  const entry = { id: "reminder-entry", actor, isOwner: true, initiative: null };
  let rolls = 0;
  const combat = {
    uuid: "Combat.reminder",
    combatants: [entry],
    async rollInitiative(ids) {
      assert.deepEqual(ids, [entry.id]);
      rolls++;
      entry.initiative = 18;
    }
  };
  const check = {
    actorUuid: actor.uuid,
    checkKind: "note",
    initiativeReminder: { combatUuid: combat.uuid, combatantId: entry.id }
  };
  const user = { id: "owner", isGM: false };
  globalThis.game = { ...before, user, combats: [combat] };
  const controls = () =>
    rollPipeline.chatControls({ check, actor, message: { flags: { spycraft2: check } }, user, checkKind: "note" });
  try {
    const button = controls().find(button => button.label === "Roll Initiative");
    assert.ok(button);
    await Promise.all([button.run(), button.run()]);
    assert.equal(rolls, 1);
    assert.match(controls().find(button => /Initiative Count 18/.test(button.label)).disabled, /already rolled/);
    entry.initiative = null;
    entry.isOwner = false;
    assert.equal(
      controls().some(button => button.label === "Roll Initiative"),
      false
    );
  } finally {
    globalThis.game = before;
  }
});

test("a sheet opens where this user last left one, fitted to the window", () => {
  const room = { width: 1600, height: 900, open: 0 };
  assert.deepEqual(rememberedPlacement({ left: 700, top: 40, width: 860, height: 760 }, room), {
    left: 700,
    top: 40,
    width: 860,
    height: 760
  });
  // A place kept on a bigger screen is pulled back inside this one.
  const small = rememberedPlacement({ left: 1500, top: 600, width: 860, height: 760 }, { width: 1280, height: 720 });
  assert.ok(small.left + small.width <= 1280 && small.top + small.height <= 720);
  assert.equal(rememberedPlacement(null, room), null);
  assert.equal(rememberedPlacement({ left: "x" }, room), null);
  const store = new Map();
  const storage = { setItem: (k, v) => store.set(k, v) };
  rememberSheetPlacement("agent", { left: 10, top: 20, width: 700, height: 500 }, storage);
  assert.deepEqual(JSON.parse(store.get("spycraft2.sheetPlacement.agent")), {
    left: 10,
    top: 20,
    width: 700,
    height: 500
  });
});

test("Add NPC lists world NPCs before compendium ones, reuses an imported copy and centres the token", async () => {
  globalThis.foundry = { ...globalThis.foundry, utils: { ...globalThis.foundry?.utils, escapeHTML: String } };
  const { npcChoices, importedCopy, viewCentreCorner } = await import("../module/apps/gc/add-npc.mjs");
  const actors = [
    { uuid: "Actor.b", name: "Thug", type: "npc" },
    {
      uuid: "Actor.a",
      name: "Anton",
      type: "npc",
      _stats: { compendiumSource: "Compendium.spycraft2.core-npcs.Actor.x" }
    },
    { uuid: "Actor.c", name: "Vector", type: "agent" }
  ];
  const packs = [
    { documentName: "Item" },
    {
      documentName: "Actor",
      collection: "spycraft2.core-npcs",
      title: "Core NPCs",
      getIndex: async () => [
        { _id: "y", name: "Soldier", type: "npc" },
        { _id: "x", name: "Guard", type: "npc" },
        { _id: "z", name: "Sample", type: "agent" }
      ]
    }
  ];
  const choices = await npcChoices({ actors, packs });
  assert.deepEqual(
    choices.map(c => [c.name, c.source]),
    [
      ["Anton", "World"],
      ["Thug", "World"],
      ["Guard", "Core NPCs"],
      ["Soldier", "Core NPCs"]
    ]
  );
  assert.equal(choices[2].uuid, "Compendium.spycraft2.core-npcs.Actor.x");
  assert.equal(importedCopy("Compendium.spycraft2.core-npcs.Actor.x", actors).name, "Anton");
  assert.equal(importedCopy("Compendium.spycraft2.core-npcs.Actor.y", actors), null);
  assert.deepEqual(viewCentreCorner({ centre: { x: 1000, y: 800 }, gridSize: 100 }), { x: 950, y: 750 });
  assert.deepEqual(viewCentreCorner({ centre: { x: 1000, y: 800 }, gridSize: 100, width: 2, height: 2 }), {
    x: 900,
    y: 700
  });
});

test("Add NPC spreads copies over free squares, numbers them, sets the side and joins the fight", async () => {
  const { spreadCorners, numberedNames, placementData, joinFight } = await import("../module/apps/gc/add-npc.mjs");
  const corners = spreadCorners({
    origin: { x: 200, y: 200 },
    count: 4,
    gridSize: 100,
    occupied: [
      { x: 200, y: 200 },
      { x: 100, y: 100, width: 1, height: 1 }
    ]
  });
  assert.equal(corners.length, 4);
  assert.equal(new Set(corners.map(c => `${c.x},${c.y}`)).size, 4, "no two share a square");
  assert.ok(!corners.some(c => (c.x === 200 && c.y === 200) || (c.x === 100 && c.y === 100)), "taken squares skipped");
  assert.deepEqual(spreadCorners({ origin: { x: 0, y: 0 }, count: 1, gridSize: 100 }), [{ x: 0, y: 0 }]);
  assert.ok(spreadCorners({ origin: { x: 0, y: 0 }, count: 5, gridSize: 100 }).every(c => c.x >= 0 && c.y >= 0));
  // The scene's rectangle bounds the spread, and a square behind a wall is skipped.
  const bounded = spreadCorners({
    origin: { x: 200, y: 200 },
    count: 6,
    gridSize: 100,
    bounds: { x: 200, y: 200, width: 300, height: 300 },
    blocked: point => point.x === 300 && point.y === 200
  });
  assert.equal(bounded.length, 6);
  assert.ok(
    bounded.every(c => c.x >= 200 && c.y >= 200 && c.x + 100 <= 500 && c.y + 100 <= 500),
    "inside the scene"
  );
  assert.ok(!bounded.some(c => c.x === 300 && c.y === 200), "not behind the wall");

  assert.deepEqual(numberedNames("Guard", 1), ["Guard"]);
  assert.deepEqual(numberedNames("Guard", 3), ["Guard 1", "Guard 2", "Guard 3"]);
  assert.deepEqual(numberedNames("Guard", 2, ["Guard 1", "Guard 4", "Guardian"]), ["Guard 5", "Guard 6"]);
  assert.deepEqual(numberedNames("Guard", 1, ["Guard"]), ["Guard 2"]);
  assert.deepEqual(numberedNames("Dr. X (clone)", 1, ["Dr. X (clone) 2"]), ["Dr. X (clone) 3"]);

  const rows = placementData(
    { name: "Guard", actorLink: true, disposition: 0 },
    {
      corners: [
        { x: 0, y: 0 },
        { x: 100, y: 0 }
      ],
      names: ["Guard 1", "Guard 2"],
      hidden: true
    }
  );
  assert.deepEqual(rows[1], {
    name: "Guard 2",
    delta: { name: "Guard 2" },
    actorLink: false,
    appendNumber: false,
    disposition: -1,
    x: 100,
    y: 0,
    hidden: true
  });
  const kept = placementData(
    { name: "Boss", actorLink: true, disposition: 1 },
    { corners: [{ x: 0, y: 0 }], names: ["Boss"], disposition: "keep" }
  );
  assert.deepEqual([kept[0].actorLink, kept[0].disposition], [true, 1]);
  assert.equal("appendNumber" in kept[0], false, "a name left alone keeps the token's own setting");
  // A Minion squad's Commander is marked on its own token (p.447), and its name still counts for numbering.
  const squad = placementData(
    { name: "Guard", actorLink: false, disposition: -1 },
    {
      corners: [
        { x: 0, y: 0 },
        { x: 100, y: 0 }
      ],
      names: ["Guard 1", "Guard 2"],
      commanderIndex: 0
    }
  );
  assert.equal(squad[0].name, "Guard 1 (Commander)");
  assert.deepEqual(squad[0].delta, { name: "Guard 1 (Commander)", system: { commander: true } });
  assert.deepEqual(squad[1].delta, { name: "Guard 2" });
  assert.deepEqual(numberedNames("Guard", 1, ["Guard 1 (Commander)", "Guard 2"]), ["Guard 3"]);

  const created = [];
  const fight = {
    combatants: [{ actorId: "guard", initiative: 14 }],
    createEmbeddedDocuments: async (_type, data) => (created.push(...data), data)
  };
  await joinFight(fight, [
    { id: "t1", actorId: "guard", hidden: false, parent: { id: "s1" } },
    { id: "t2", actorId: "thug", hidden: true, parent: { id: "s1" } }
  ]);
  assert.deepEqual(created, [
    { tokenId: "t1", sceneId: "s1", actorId: "guard", hidden: false, initiative: 14 },
    { tokenId: "t2", sceneId: "s1", actorId: "thug", hidden: true }
  ]);
});

test("an NPC sheet may be narrower than an agent sheet", async () => {
  const { sheetPlacement } = await import("../module/sheets/sheet-placement.mjs");
  const room = { width: 1280, height: 720, sidebar: 348, open: 0 };
  assert.equal(sheetPlacement({ width: 480, height: 640 }, room, "npc").width, 480);
  assert.equal(sheetPlacement({ width: 860, height: 760 }, { ...room, width: 1000 }, "agent").width, 640);
  assert.equal(rememberedPlacement({ left: 0, top: 0, width: 300, height: 500 }, room, "npc").width, 420);
  assert.equal(rememberedPlacement({ left: 0, top: 0, width: 300, height: 500 }, room, "agent").width, 640);
  // The GC Console in its own window at the left: a new sheet opens beside it when the map has room for both.
  const wide = { ...room, width: 1920, height: 1080 };
  assert.equal(
    sheetPlacement({ width: 480, height: 640 }, { ...wide, avoid: { left: 110, width: 720 } }, "npc").left,
    842
  );
  assert.equal(
    sheetPlacement({ width: 480, height: 640 }, { ...room, avoid: { left: 110, width: 720 } }, "npc").left,
    110
  );
  assert.equal(
    sheetPlacement({ width: 480, height: 640 }, { ...wide, avoid: { left: 1200, width: 300 } }, "npc").left,
    110
  );
});

test("a dialog field marked for one choice shows only while that choice is made", async () => {
  const { whenMatches, focusFirstField } = await import("../module/apps/dialog-kit.mjs");
  const form = { kind: "security", id: "ready" };
  const valueOf = name => form[name];
  assert.equal(whenMatches("kind=security", valueOf), true);
  assert.equal(whenMatches("kind=bundle|other", valueOf), false);
  assert.equal(whenMatches("id!=press|ready", valueOf), false);
  assert.equal(whenMatches("id!=press", valueOf), true);
  assert.equal(whenMatches("", valueOf), true, "an unmarked field always shows");
  assert.equal(whenMatches("missing=x", valueOf), false);
  // The keyboard starts in the first field a person fills in, not on a tick box or the submit button.
  assert.equal(
    focusFirstField('<input type="checkbox" name="a" /><select name="b"></select><input name="c" />'),
    '<input type="checkbox" name="a" /><select autofocus name="b"></select><input name="c" />'
  );
});

test("a renamed NPC takes its tokens along unless the GC named them by hand", async () => {
  const { renamedTokenName } = await import("../module/rules/creation-defaults.mjs");
  assert.equal(renamedTokenName("Guard", "Guard", "Sentry"), "Sentry");
  assert.equal(renamedTokenName("Guard 3", "Guard", "Sentry"), "Sentry 3");
  assert.equal(renamedTokenName("Guardian", "Guard", "Sentry"), null);
  assert.equal(renamedTokenName("Guard captain", "Guard", "Sentry"), null);
  assert.equal(renamedTokenName("The Broker", "Guard", "Sentry"), null);
  assert.equal(renamedTokenName("Guard", "Guard", "Guard"), null);
  assert.equal(renamedTokenName(undefined, "Guard", "Sentry"), null);
  assert.equal(renamedTokenName("Guard (2)", "Guard", "Sentry"), "Sentry (2)", "Foundry's own numbering follows");
  const { renamedFromAny } = await import("../module/rules/creation-defaults.mjs");
  assert.equal(renamedFromAny("Guard 2", ["Sentry", "Guard"], "Watch"), "Watch 2", "a token behind a quick rename");
  assert.equal(renamedFromAny("Bob", ["Sentry", "Guard"], "Watch"), null);
});

test("a dialog's Cancel button answers like closing the dialog", async () => {
  const { cancellable } = await import("../module/apps/dialog-kit.mjs");
  assert.equal(await cancellable(async () => "cancel", {}), null, "Foundry answers a plain button with its name");
  assert.deepEqual(await cancellable(async options => options, { name: "x" }), { name: "x" });
  assert.equal(await cancellable(async () => null, {}), null);
});

test("a hidden field's limits are set aside so it cannot hold the dialog, and come back when it shows", async () => {
  const { relaxHiddenRules, freeCancel } = await import("../module/apps/dialog-kit.mjs");
  const attrs = new Map([
    ["max", "8"],
    ["required", ""]
  ]);
  const control = {
    dataset: {},
    hasAttribute: name => attrs.has(name),
    getAttribute: name => attrs.get(name),
    setAttribute: (name, value) => attrs.set(name, value),
    removeAttribute: name => attrs.delete(name)
  };
  const field = { hidden: true, querySelectorAll: () => [control] };
  relaxHiddenRules(field);
  assert.deepEqual([...attrs.keys()], []);
  field.hidden = false;
  relaxHiddenRules(field);
  assert.deepEqual(Object.fromEntries(attrs), { max: "8", required: "" });
  assert.equal(control.dataset.heldRules, undefined);
  const cancel = {};
  freeCancel({ querySelectorAll: () => [cancel] });
  assert.equal(cancel.formNoValidate, true);
});

test("Add NPC: a stale import is not reused, and a hex grid's corners land on the grid", async () => {
  const { importedCopy, onGrid } = await import("../module/apps/gc/add-npc.mjs");
  const uuid = "Compendium.spycraft2.core-npcs.Actor.x";
  const actors = [{ name: "Anton", _stats: { compendiumSource: uuid, createdTime: 100 } }];
  assert.equal(importedCopy(uuid, actors, { _stats: { modifiedTime: 50 } }).name, "Anton");
  assert.equal(importedCopy(uuid, actors, { _stats: { modifiedTime: 200 } }), null, "rebuilt since the import");
  const square = [{ x: 0, y: 0 }];
  assert.equal(onGrid(square, { isSquare: true }), square);
  const hex = {
    isSquare: false,
    getTopLeftPoint: p => ({ x: Math.round(p.x / 87) * 87, y: Math.round(p.y / 100) * 100 })
  };
  assert.deepEqual(
    onGrid(
      [
        { x: 0, y: 0 },
        { x: 100, y: 0 },
        { x: 10, y: 0 }
      ],
      hex
    ),
    [
      { x: 0, y: 0 },
      { x: 87, y: 0 }
    ]
  );
});

test("a token placed for an NPC with no vitality or wounds shows no bars, not 0 / 0 (XG1-16)", () => {
  const bars = { bar1: { attribute: "vitality" }, bar2: { attribute: "wounds" } };
  const npc = (vitality, wounds) => ({ type: "npc", system: { vitality: { max: vitality }, wounds: { max: wounds } } });
  assert.deepEqual(poollessNpcBars(npc(0, 0), bars), { bar1: { attribute: null }, bar2: { attribute: null } });
  // A special or promoted NPC keeps its bars; so does an agent, and a bar set to something else.
  assert.equal(poollessNpcBars(npc(12, 10), bars), null);
  assert.equal(poollessNpcBars({ type: "agent", system: {} }, bars), null);
  assert.deepEqual(poollessNpcBars(npc(0, 0), { bar1: { attribute: "actionDice" }, bar2: { attribute: "wounds" } }), {
    bar2: { attribute: null }
  });
  assert.equal(poollessNpcBars(npc(0, 0), {}), null);
});

test("a new NPC's token is hostile and readable by the GC; a special one is linked with its two bars (B-062)", () => {
  assert.deepEqual(npcTokenDefaults({}, "standard"), { disposition: -1, displayName: 20 });
  assert.deepEqual(npcTokenDefaults({}, "special"), {
    disposition: -1,
    displayName: 20,
    actorLink: true,
    displayBars: 40,
    bar1: { attribute: "vitality" },
    bar2: { attribute: "wounds" }
  });
  // What the creator chose is kept.
  assert.deepEqual(npcTokenDefaults({ disposition: 1, displayName: 0 }, "standard"), null);
  assert.equal(npcTokenDefaults({ actorLink: false }, "special").actorLink, undefined);
});

test("copies laid out on a hex grid never share a hex and the group keeps its size (B-230)", async () => {
  const { spreadCorners } = await import("../module/apps/gc/add-npc.mjs");
  // A coarse snap that maps two neighbouring squares of each row onto one cell, as a hex row offset can.
  const snap = point => ({ x: Math.floor(point.x / 200) * 200, y: point.y });
  const corners = spreadCorners({ origin: { x: 400, y: 400 }, count: 6, gridSize: 100, snap });
  assert.equal(corners.length, 6);
  assert.equal(new Set(corners.map(point => `${point.x},${point.y}`)).size, 6);
});

test("an unlinked copy's own actor carries the token's name, at placement and after a rename (B-251)", async () => {
  const { placementData } = await import("../module/apps/gc/add-npc.mjs");
  const { unlinkedRename } = await import("../module/apps/token-links.mjs");
  const placed = placementData(
    { name: "Guard", actorLink: false },
    {
      corners: [
        { x: 0, y: 0 },
        { x: 100, y: 0 }
      ],
      names: ["Guard 1", "Guard 2"],
      commanderIndex: 1
    }
  );
  assert.equal(placed[0].delta.name, "Guard 1");
  assert.deepEqual(placed[1].delta, { name: "Guard 2 (Commander)", system: { commander: true } });
  // A lone linked token keeps the actor's own name.
  assert.equal(
    placementData({ name: "Boss", actorLink: true }, { corners: [{ x: 0, y: 0 }], names: [] })[0].delta,
    undefined
  );
  const token = { actorLink: false, actor: { name: "Guard 1" } };
  assert.equal(unlinkedRename(token, { name: "Sergeant" }), "Sergeant");
  assert.equal(unlinkedRename(token, { name: "Guard 1" }), null);
  assert.equal(unlinkedRename({ ...token, actorLink: true }, { name: "Sergeant" }), null);
  assert.equal(unlinkedRename(token, { x: 5 }), null);
});

test("the save dialog always offers the GC's modifier (B-102)", async () => {
  await import("../module/rolls/dialogs/save.mjs");
  const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
  const content = rollPipeline.dialog({
    dialog: "save",
    actor: { system: {} },
    feats: new Set(),
    key: "fort",
    stillStandingContent: "",
    options: {}
  });
  assert.match(content, /name="situationalModifier"/);
});

test("a card's dice formula reads as a player writes it", async () => {
  const { tidyFormulaText } = await import("../module/rules/formula-text.mjs");
  assert.equal(tidyFormulaText("max(1,4d4 + (0))"), "4d4");
  assert.equal(tidyFormulaText("1d8 + 1 + (0)"), "1d8 + 1");
  assert.equal(tidyFormulaText("max(1, 2d6 + (-1))"), "2d6 - 1");
  assert.equal(tidyFormulaText("1d20 + 5"), "1d20 + 5");
});

test("patches use Foundry 14's update operators when the core has them, and the old key marks otherwise", async () => {
  const { deletionEntry, replacementEntry, recordReplacementPatch } = await import("../module/rules/record-patch.mjs");
  assert.deepEqual(deletionEntry("flags.spycraft2.x"), ["flags.spycraft2.-=x", null]);
  assert.deepEqual(replacementEntry("system.track", { a: 1 }), ["system.==track", { a: 1 }]);
  const saved = globalThis.foundry;
  class ForcedDeletion {
    static create() {
      return new ForcedDeletion();
    }
  }
  class ForcedReplacement {
    constructor(value) {
      this.value = value;
    }
    static create(value) {
      return new ForcedReplacement(value);
    }
  }
  globalThis.foundry = { data: { operators: { ForcedDeletion, ForcedReplacement } } };
  try {
    const [key, gone] = deletionEntry("flags.spycraft2.x");
    assert.equal(key, "flags.spycraft2.x");
    assert.ok(gone instanceof ForcedDeletion);
    const [path, value] = replacementEntry("system.track", { a: 1 });
    assert.equal(path, "system.track");
    assert.deepEqual(value.value, { a: 1 });
    const patch = recordReplacementPatch("system.rec", { a: 1 }, { a: 0, b: 2 });
    assert.ok(patch["system.rec.b"] instanceof ForcedDeletion);
    assert.ok(!Object.keys(patch).some(k => k.includes("-=")));
  } finally {
    globalThis.foundry = saved;
  }
});

test("giving back a spent pip removes the action it names, not the latest one", async () => {
  const { giveBackAction } = await import("../module/rules/action-budget.mjs");
  const state = { round: 1, used: 2, sources: ["Attack", "Reload"] };
  assert.deepEqual(giveBackAction(state, 0), { round: 1, used: 1, sources: ["Reload"] });
  assert.deepEqual(giveBackAction(state, 1), { round: 1, used: 1, sources: ["Attack"] });
});

test("placing an NPC and recording it for XP are two decisions: the record is offered after placing (#252)", async () => {
  const { recordForXPAfterPlacing } = await import("../module/apps/gc/add-npc.mjs");
  const actor = { name: "Guard", type: "npc" };
  let asked;
  const answer = value => async options => {
    asked = options;
    return value;
  };
  assert.equal(await recordForXPAfterPlacing(actor, ["Guard 1", "Guard 2"], answer(true)), true);
  assert.equal(asked.yes.label, "Record for XP");
  assert.equal(asked.no.label, "Not now");
  assert.match(asked.content, /Guard 1, Guard 2 placed/);
  assert.equal(await recordForXPAfterPlacing(actor, ["Guard"], answer(false)), false);
  assert.equal(await recordForXPAfterPlacing(actor, ["Guard"], answer(null)), false, "closing it records nothing");
});

test("a conveyance combat action is offered after the skill's ordinary checks", async () => {
  const { orderSkillChecks } = await import("../module/rules/skill-check-order.mjs");
  const ordered = orderSkillChecks([
    { id: "conveyance-bull-rush", mode: "Active", tags: "", operatorKind: "vehicle" },
    { id: "maneuver", mode: "Active", tags: "Gear Only" }
  ]);
  assert.deepEqual(
    ordered.map(check => check.id),
    ["maneuver", "conveyance-bull-rush"]
  );
});

test("check order keeps its tiers whatever the mode: ordinary, conveyance action, then answers", () => {
  const ordered = orderSkillChecks([
    { id: "answer", mode: "Active", tags: "", role: "defender" },
    { id: "ram", mode: "Active", tags: "", operatorKind: "vehicle" },
    { id: "secret-geared", mode: "Secret", tags: "Gear Only" },
    { id: "plain", mode: "Active", tags: "" }
  ]);
  assert.deepEqual(
    ordered.map(check => check.id),
    ["plain", "secret-geared", "ram", "answer"]
  );
});

test("the XP offer after a fight lists hostile NPC types not yet recorded, once each", async () => {
  const { unrecordedOpposition } = await import("../module/apps/gc/combat.mjs");
  const npc = (uuid, disposition, extra = {}) => ({
    actor: { type: "npc", uuid, ...extra },
    token: { disposition }
  });
  const fight = {
    combatants: [
      npc("Actor.guard", -1),
      npc("Actor.guard", -1),
      npc("Actor.ally", 1),
      npc("Actor.bystander", 0),
      npc("Actor.mole", -2),
      npc("Actor.listed", -1),
      npc("Actor.skipped", -1),
      { actor: { type: "agent", uuid: "Actor.agent" }, token: { disposition: 1 } }
    ]
  };
  const options = {
    mission: { active: true },
    recorded: actor => actor.uuid === "Actor.listed",
    skipped: new Set(["Actor.skipped"])
  };
  assert.deepEqual(
    unrecordedOpposition(fight, options).map(actor => actor.uuid),
    ["Actor.guard", "Actor.mole"]
  );
  assert.deepEqual(unrecordedOpposition(fight, { ...options, mission: { active: false } }), []);
});

test("a placed copy renamed on its sheet renames its token, and only then", async () => {
  const { tokenActorRename } = await import("../module/apps/token-links.mjs");
  const copy = { isToken: true, token: { name: "Police Officer" } };
  assert.equal(tokenActorRename(copy, { name: "Sergeant Okoro" }), "Sergeant Okoro");
  assert.equal(tokenActorRename(copy, { name: "Police Officer" }), null);
  assert.equal(tokenActorRename({ isToken: false }, { name: "Sergeant Okoro" }), null);
  assert.equal(tokenActorRename(copy, { system: {} }), null);
});

test("a named-focus skill fills in a sole owned focus and only lists several", async () => {
  const { ownedFocusChoice } = await import("../module/rolls/dialogs/skill.mjs");
  const before = globalThis.CONFIG;
  globalThis.CONFIG = { ...(before ?? {}), SPYCRAFT: { ...(before?.SPYCRAFT ?? {}), focuses: { drive: ["A", "B"] } } };
  try {
    const actor = focuses => ({ system: { focuses: { drive: focuses } } });
    const one = ownedFocusChoice(actor(["Standard Ground Vehicles"]), "drive");
    assert.equal(one.focusDefault, "Standard Ground Vehicles");
    const two = ownedFocusChoice(actor(["Standard Ground Vehicles", "Watercraft"]), "drive");
    assert.equal(two.focusDefault, "");
    assert.deepEqual(two.ownedFocuses, ["Standard Ground Vehicles", "Watercraft"]);
    assert.ok(two.focusListId);
    const other = ownedFocusChoice(actor(["x"]), "notice");
    assert.equal(other.focusListId, "");
  } finally {
    globalThis.CONFIG = before;
  }
});

test("the console window counts as moved only past two pixels, or when a size stops being a number", async () => {
  const { placementMoved } = await import("../module/apps/gc/console-view.mjs");
  const opened = { left: 214, top: 60, width: 480, height: 700 };
  assert.equal(placementMoved(opened, { ...opened, left: 215 }), false);
  assert.equal(placementMoved(opened, { ...opened, left: 300 }), true);
  assert.equal(placementMoved({ ...opened, height: "auto" }, { ...opened, height: "auto" }), false);
  assert.equal(placementMoved({ ...opened, height: "auto" }, { ...opened, height: 640 }), true);
});

test("a skill with named focuses asks for the focus on the dialog's first view", async () => {
  // The choice is a select outside the fold; the fold holds the free field only for skills with no focus list.
  const listed = renderSkillOptions({ focusListId: "f", ownedFocuses: ["A"], focusDefault: "A" });
  const fold = html => html.search(/<details[\s>]/);
  const select = listed.indexOf('<select name="focus"');
  assert.ok(select > 0 && fold(listed) > select);
  assert.doesNotMatch(listed, /<input name="focus"/);
  const free = renderSkillOptions({});
  assert.doesNotMatch(free, /<select name="focus"/);
  assert.ok(fold(free) > 0 && free.indexOf('<input name="focus"') > fold(free));
  // A sole focus is the only default, and it is always one of the options, so the list never falls to a first row.
  const { ownedFocusChoice } = await import("../module/rolls/dialogs/skill.mjs");
  CONFIG.SPYCRAFT ??= {};
  const before = CONFIG.SPYCRAFT.focuses;
  CONFIG.SPYCRAFT.focuses = { ...before, drive: ["A", "B"] };
  try {
    for (const owned of [["A"], ["A", "B"], []]) {
      const choice = ownedFocusChoice({ system: { focusTotals: { drive: owned } } }, "drive");
      assert.ok(!choice.focusDefault || choice.ownedFocuses.includes(choice.focusDefault));
      assert.equal(!!choice.focusDefault, owned.length === 1);
      // A focus the agent lacks can still be named, and is never listed twice.
      assert.deepEqual(choice.otherFocuses, owned.length ? ["A", "B"].filter(f => !owned.includes(f)) : []);
    }
    // Profession focuses have no fixed list: the field stays typed, so any focus can be named.
    const typed = ownedFocusChoice({ system: { focusTotals: { profession: ["Journalist"] } } }, "profession");
    assert.equal(typed.focusTyped, true);
    assert.equal(ownedFocusChoice({ system: { focusTotals: { drive: ["A"] } } }, "drive").focusTyped, false);
  } finally {
    CONFIG.SPYCRAFT.focuses = before;
  }
});

test("a renamed token's combatant is prepared again before the tracker is redrawn", async () => {
  const hooks = {},
    order = [];
  const before = { Hooks: globalThis.Hooks, ui: globalThis.ui, game: globalThis.game };
  globalThis.Hooks = { on: (name, fn) => (hooks[name] ??= []).push(fn), once() {}, callAll: () => order.push("relay") };
  globalThis.ui = { combat: { render: () => order.push("render") } };
  globalThis.game = { ...globalThis.game, settings: { register() {} } };
  try {
    const { installTokenLinks } = await import("../module/apps/token-links.mjs");
    installTokenLinks();
    const token = { combatant: { reset: () => order.push("reset") } };
    for (const fn of hooks.updateToken ?? []) fn(token, { name: "Orlov" });
    assert.deepEqual(order.slice(0, 2), ["reset", "render"]);
    // Not for a change that leaves the name alone, or a token with no combatant.
    order.length = 0;
    for (const fn of hooks.updateToken ?? []) fn(token, { x: 100 });
    for (const fn of hooks.updateToken ?? []) fn({ combatant: null }, { name: "Orlov" });
    assert.deepEqual(order, []);
  } finally {
    for (const [key, value] of Object.entries(before))
      if (value === undefined) delete globalThis[key];
      else globalThis[key] = value;
  }
});

test("a tool used from the console search keeps the focus only when the redraw dropped it", async () => {
  const { keepsUsedFocus } = await import("../module/apps/tool-search.mjs");
  const body = { tagName: "BODY" },
    search = { tagName: "INPUT" },
    neighbour = { tagName: "BUTTON" },
    field = { tagName: "INPUT" };
  const doc = { body, activeElement: body };
  const root = { ownerDocument: doc, contains: node => node === neighbour || node === used };
  const used = { isConnected: true, closest: () => null };
  for (const active of [null, body, search, neighbour]) {
    doc.activeElement = active;
    assert.equal(keepsUsedFocus(used, root, search), true);
  }
  // A tool that moved the focus on purpose, one already focused, one gone or hidden: left alone.
  doc.activeElement = field;
  assert.equal(keepsUsedFocus(used, root, search), false);
  // A button the focus moved to outside the surface (another window) is left alone too.
  doc.activeElement = { tagName: "BUTTON" };
  assert.equal(keepsUsedFocus(used, root, search), false);
  doc.activeElement = used;
  assert.equal(keepsUsedFocus(used, root, search), false);
  doc.activeElement = body;
  assert.equal(keepsUsedFocus({ ...used, isConnected: false }, root, search), false);
  assert.equal(keepsUsedFocus({ ...used, closest: () => ({}) }, root, search), false);
});

test("the console's view switch stays above a running fight", () => {
  const html = createEnvironment().render(`${SYSTEM_PATH}templates/apps/gc-console.hbs`, {
    combat: { started: true, round: 1 },
    views: [{ id: "play", label: "Play" }]
  });
  const views = html.indexOf('class="gc-views"'),
    fight = html.indexOf('data-section="combat"');
  assert.ok(views > 0 && fight > views);
});

test("a focus the agent lacks shows its cost on the option itself", () => {
  const html = renderSkillOptions({ focusListId: "f", ownedFocuses: ["A"], otherFocuses: ["B"] });
  assert.match(html, /<option value="B">B \(half ranks\)<\/option>/);
});

test("a cover save reports whether it held, for the review to set the outcome", async () => {
  const { coverSaveOutcome, coverReviewOwed } = await import("../module/apps/cover-interception.mjs");
  assert.equal(coverSaveOutcome(true), "held");
  assert.equal(coverSaveOutcome(false), "penetrated");
  // Everything owed is named in one refusal, with the first control owed; direct hits are not reviewed.
  const rows = [{ index: 1 }, { index: 2 }, { index: 3 }];
  const owed = coverReviewOwed(rows, 1, { result3: "penetrated", remaining3: " " });
  assert.equal(owed.field, "result2");
  assert.match(owed.reason, /Shot 2: choose/);
  assert.match(owed.reason, /Shot 3 penetrated: enter the damage/);
  assert.match(owed.reason, /Tick the box/);
  assert.doesNotMatch(owed.reason, /Shot 1/);
  assert.equal(
    coverReviewOwed(rows, 1, { result2: "held", result3: "penetrated", remaining3: "0", confirmed: true }),
    null
  );
});
