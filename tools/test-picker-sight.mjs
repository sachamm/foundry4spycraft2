/**
 * Target and opponent pickers offer a player only what they can see on the scene on view, and measure nothing to a
 * token out of their sight. The GC is offered everyone. With no scene, or without token vision, only tokens the GC
 * hid are held back (issue #606).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

globalThis.foundry = { utils: { escapeHTML }, applications: { api: { DialogV2: {} } } };
globalThis.CONST = { GRID_DIAGONALS: { EQUIDISTANT: 0, EXACT: 1, ALTERNATING_1: 4 } };
globalThis.CONFIG = { Canvas: { polygonBackends: { sight: { testCollision: () => false } } } };

const { sightLimited, tokenSeen, sceneSight } = await import("../module/apps/sight.mjs");
const { attackCharacterTargetChoices, observedAttackTargetChoices, observedAttackTargetContent, scopeToScene } =
  await import("../module/apps/character-target.mjs");
const { measureAttack, meleeReach, soleOpponent } = await import("../module/apps/map.mjs");
const { diversionContent } = await import("../module/apps/diversion.mjs");
const { tauntContent } = await import("../module/apps/taunt.mjs");
const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
const { Refusal } = await import("../module/error-notices.mjs");

/** A character with one token on the scene. `seen` is what the canvas shows this user; `readable` their sheet. */
function piece(id, column, { seen = true, hidden = false, disposition = -1, readable = false, name = id } = {}) {
  const actor = {
    id,
    uuid: `Actor.${id}`,
    name: `${name} (sheet)`,
    type: id === "hero" || id === "ally" ? "agent" : "npc",
    system: {},
    statuses: new Set(),
    isOwner: id === "hero",
    testUserPermission: () => readable
  };
  const document = {
    id: `t-${id}`,
    actorId: id,
    name,
    x: column * 100,
    y: 0,
    width: 1,
    height: 1,
    elevation: 0,
    disposition,
    hidden,
    actor
  };
  const object = { id: document.id, name, document, actor, visible: seen && !hidden, controlled: id === "hero" };
  document.object = object;
  actor.getActiveTokens = () => [object];
  return { actor, document, object };
}

/** A scene with these pieces, seen by a player or the GC, with or without token vision. */
function view(pieces, { gm = false, tokenVision = true, combat = null, targets = [], actors = null } = {}) {
  const scene = { id: "scene", tokenVision, grid: { distance: 5 }, tokens: pieces.map(p => p.document) };
  for (const p of pieces) p.document.parent = scene;
  globalThis.canvas = {
    ready: true,
    scene,
    visibility: { tokenVision },
    grid: { size: 100, distance: 5, diagonals: 0 },
    tokens: { placeables: pieces.map(p => p.object) }
  };
  globalThis.game = {
    settings: { get: () => true },
    user: { isGM: gm, targets: new Set(targets.map(p => p.object)) },
    actors: actors ?? pieces.map(p => p.actor),
    combat,
    combats: combat ? [combat] : []
  };
}
const fight = pieces => ({
  started: true,
  turns: pieces.map(p => ({ actor: p.actor, token: p.document, name: p.document.name, hidden: p.document.hidden })),
  get combatants() {
    return this.turns;
  }
});
const names = rows => rows.map(row => row.name);
const uuids = rows => rows.map(row => row.uuid);

const cast = () => ({
  hero: piece("hero", 0, { disposition: 1, readable: true, name: "Hero" }),
  ally: piece("ally", 12, { disposition: 1, readable: true, seen: false, name: "Ally" }),
  guard: piece("guard", 3, { name: "Guard" }),
  sniper: piece("sniper", 8, { seen: false, name: "Sniper" }),
  lurker: piece("lurker", 2, { hidden: true, name: "Lurker" })
});

test("sight limits a player only on a scene with token vision; the GC never", () => {
  const c = cast(),
    all = Object.values(c);
  view(all);
  assert.equal(sightLimited(), true);
  assert.equal(tokenSeen(c.guard.object), true);
  assert.equal(tokenSeen(c.guard.document), true, "a token document is read through its drawn token");
  assert.equal(tokenSeen(c.sniper.object), false);
  assert.equal(tokenSeen(c.lurker.document), false);
  assert.deepEqual([...sceneSight().unseen].sort(), ["Actor.ally", "Actor.lurker", "Actor.sniper"]);

  view(all, { gm: true });
  assert.equal(sightLimited(), false);
  assert.equal(tokenSeen(c.sniper.object), true);
  assert.equal(tokenSeen(c.lurker.object), true);
  assert.equal(sceneSight().unseen.size, 0);

  view(all, { tokenVision: false });
  assert.equal(sightLimited(), false);
  assert.equal(tokenSeen(c.sniper.object), true, "without token vision nothing is out of sight");
  assert.equal(tokenSeen(c.lurker.object), false, "a token the GC hid is still held back");

  globalThis.canvas = { ready: false, scene: null };
  assert.equal(sightLimited(), false);
  assert.equal(tokenSeen(c.sniper.object), true);
  assert.equal(sceneSight().onScene.size, 0);
});

test("the attack picker offers a player the opponents in sight, not one behind a wall or hidden, in or out of a fight", () => {
  const c = cast(),
    all = Object.values(c);
  view(all);
  assert.deepEqual(names(observedAttackTargetChoices(c.hero.actor)), ["Guard"]);
  // The tracker lists the fight; a combatant out of sight is still not offered, nor a hidden one, nor an ally whose
  // sheet the player can open.
  view(all, { combat: fight(all) });
  assert.deepEqual(names(observedAttackTargetChoices(c.hero.actor)), ["Guard"]);
  // A target kept from before it went out of sight is not offered again.
  view(all, { combat: fight(all), targets: [c.sniper] });
  assert.deepEqual(names(observedAttackTargetChoices(c.hero.actor)), ["Guard"]);
  const content = observedAttackTargetContent(c.hero.actor);
  assert.doesNotMatch(content, /Sniper|Lurker|Ally/);
  assert.match(content, /data-sc2-sight-note[^>]*>Only characters you can see on the map are listed\./);
});

test("with nobody in sight the picker is empty: the world's characters are not offered instead", () => {
  const c = cast(),
    all = [c.hero, c.ally, c.sniper, c.lurker];
  view(all, { actors: [...all.map(p => p.actor), piece("elsewhere", 0, { readable: true }).actor] });
  assert.deepEqual(observedAttackTargetChoices(c.hero.actor), []);
  assert.match(observedAttackTargetContent(c.hero.actor), /No target on the map/);
});

test("the GC is offered every token on the scene and every combatant", () => {
  const c = cast(),
    all = Object.values(c);
  view(all, { gm: true, combat: fight(all) });
  assert.deepEqual(names(observedAttackTargetChoices(c.hero.actor)).sort(), ["Ally", "Guard", "Lurker", "Sniper"]);
  assert.doesNotMatch(observedAttackTargetContent(c.hero.actor), /data-sc2-sight-note/);
});

test("without token vision every token not hidden is offered, and with no scene the list is as before", () => {
  const c = cast(),
    all = Object.values(c);
  view(all, { tokenVision: false });
  assert.deepEqual(names(observedAttackTargetChoices(c.hero.actor)).sort(), ["Ally", "Guard", "Sniper"]);
  assert.doesNotMatch(observedAttackTargetContent(c.hero.actor), /data-sc2-sight-note/);

  // No scene: the characters whose sheets the player can open, as before.
  globalThis.canvas = { ready: false, scene: null };
  game.actors = all.map(p => p.actor);
  assert.deepEqual(names(observedAttackTargetChoices(c.hero.actor)), ["Ally (sheet)"]);
});

test("an opponent list is kept to the scene and the current combat, without anyone a player cannot see", () => {
  const c = cast(),
    all = Object.values(c);
  const away = piece("away", 0, { readable: true, name: "Away" }).actor,
    readable = p => {
      p.actor.testUserPermission = () => true;
      return p;
    };
  for (const p of all) readable(p);
  const world = [...all.map(p => p.actor), away];

  view(all, { actors: world });
  assert.deepEqual(uuids(attackCharacterTargetChoices({ pick: true })).sort(), ["Actor.guard", "Actor.hero"]);
  assert.equal(attackCharacterTargetChoices().length, world.length, "a recorded character is still found by uuid");

  // Without token vision: the scene's characters, less the hidden one; nobody from elsewhere in the world.
  view(all, { tokenVision: false, actors: world });
  assert.deepEqual(uuids(attackCharacterTargetChoices({ pick: true })).sort(), [
    "Actor.ally",
    "Actor.guard",
    "Actor.hero",
    "Actor.sniper"
  ]);

  // A combatant with no token on this scene belongs to the current combat and is offered; a hidden one is not.
  const offMap = { actor: away, token: null, hidden: false },
    hiddenRow = { actor: piece("ghost", 0, { readable: true }).actor, token: null, hidden: true };
  view(all, { actors: [...world, hiddenRow.actor], combat: { started: true, turns: [offMap, hiddenRow] } });
  assert.deepEqual(uuids(attackCharacterTargetChoices({ pick: true })).sort(), [
    "Actor.away",
    "Actor.guard",
    "Actor.hero"
  ]);

  // The GC keeps everyone: the scene's characters first, then the rest of the world.
  view(all, { gm: true, actors: [away, ...all.map(p => p.actor)] });
  const forGC = uuids(attackCharacterTargetChoices({ pick: true }));
  assert.equal(forGC.length, world.length);
  assert.equal(forGC.at(-1), "Actor.away");

  // A scene with none of the listed characters on it, and no token vision: the list stays whole.
  view([], { tokenVision: false, actors: world });
  assert.equal(attackCharacterTargetChoices({ pick: true }).length, world.length);
  assert.deepEqual(scopeToScene([]), []);

  // No scene at all: nothing changes.
  globalThis.canvas = { ready: false, scene: null };
  assert.equal(attackCharacterTargetChoices({ pick: true }).length, world.length);
});

test("nothing is measured for a player to a token out of sight; the GC's measurement is unchanged", () => {
  const c = cast(),
    all = Object.values(c);
  view(all, { targets: [c.sniper] });
  assert.equal(measureAttack(c.hero.actor), null, "the map's target is out of sight");
  assert.equal(measureAttack(c.hero.actor, {}, c.sniper.object), null, "so is one named in the dialog");
  assert.equal(meleeReach(c.hero.actor, 5, c.sniper.actor.uuid), null);
  assert.equal(measureAttack(c.hero.actor, {}, c.guard.object).distanceFeet, 15);
  assert.equal(meleeReach(c.hero.actor, 5, c.guard.actor.uuid).distanceFeet, 15);

  view(all, { gm: true, targets: [c.sniper] });
  assert.equal(measureAttack(c.hero.actor).distanceFeet, 40);
  assert.equal(meleeReach(c.hero.actor, 5, c.sniper.actor.uuid).distanceFeet, 40);
});

test("a measured attack names nobody out of the player's sight in the line of fire or among flanking partners", () => {
  const hero = piece("hero", 0, { disposition: 1, readable: true, name: "Hero" }),
    guard = piece("guard", 4, { name: "Guard" }),
    between = piece("between", 2, { seen: false, name: "Unseen Bystander", disposition: 0 }),
    partner = piece("partner", 5, { seen: false, name: "Unseen Partner", disposition: 1 });
  view([hero, guard, between, partner]);
  const shown = measureAttack(hero.actor, {}, guard.object);
  assert.deepEqual(shown.inLine, []);
  assert.deepEqual(shown.flankers, []);
  assert.equal(shown.flanked, false);

  view([hero, guard, between, partner], { gm: true });
  assert.deepEqual(measureAttack(hero.actor, {}, guard.object).inLine, ["Unseen Bystander"]);
});

test("the suggested target is never an opponent the player cannot see", () => {
  const c = cast();
  // Two opponents standing, one out of sight: the one in sight is the only one it can be for this player.
  view([c.hero, c.guard, c.sniper]);
  assert.equal(soleOpponent(c.hero.actor, fight([c.hero, c.guard, c.sniper])), "Actor.guard");
  // Only the opponent out of sight is standing: nobody is suggested.
  view([c.hero, c.sniper]);
  assert.equal(soleOpponent(c.hero.actor, fight([c.hero, c.sniper])), null);
  // The GC is suggested the nearest of the two, as before.
  view([c.hero, c.guard, c.sniper], { gm: true });
  assert.equal(soleOpponent(c.hero.actor, fight([c.hero, c.guard, c.sniper])), "Actor.guard");
  view([c.hero, c.sniper], { gm: true });
  assert.equal(soleOpponent(c.hero.actor, fight([c.hero, c.sniper])), "Actor.sniper");
});

test("the Diversion lists opponents in sight by token name, sheet readable or not, and refuses one out of sight", () => {
  const c = cast(),
    all = Object.values(c);
  view(all, { combat: fight(all) });
  const content = diversionContent("bluff", c.hero.actor);
  assert.match(content, /<option value="Actor\.guard">Guard<\/option>/, "by token name, without the sheet");
  assert.doesNotMatch(content, /Sniper|Lurker|Ally|Hero/);
  assert.match(content, /Only characters you can see on the map are listed\./);

  const read = uuid =>
    rollPipeline.read({ dialog: "skill", actor: c.hero.actor, key: "bluff" }, { diversionOpponentUuid: uuid });
  assert.deepEqual(
    [read("Actor.guard").diversionOpponentUuid, read("Actor.guard").diversionOpponentName],
    ["Actor.guard", "Guard"]
  );
  assert.throws(() => read("Actor.sniper"), /no longer in view/);
  assert.throws(() => read("Actor.lurker"), /no longer in view/);
  assert.throws(() => read("Actor.hero"), /no longer in view/, "never the character itself");

  // The GC may name anyone: the scene's characters, then the rest of the world.
  const away = piece("away", 0, { name: "Away" }).actor;
  view(all, { gm: true, actors: [...all.map(p => p.actor), away] });
  const forGC = diversionContent("bluff", c.hero.actor);
  for (const name of ["Guard", "Sniper", "Lurker", "Ally", "Away \\(sheet\\) \\(not on the scene\\)"])
    assert.match(forGC, new RegExp(`>${name}<`));
  assert.doesNotMatch(forGC, /Guard \(sheet\)/, "a character on the scene is listed once, by its token");
  assert.doesNotMatch(forGC, /Only characters you can see/);
  // The picker's note is not part of the name the roll records.
  assert.deepEqual(read("Actor.away"), { diversionOpponentUuid: "Actor.away", diversionOpponentName: "Away (sheet)" });
});

test("the Taunt lists opponents in sight by token name, sheet readable or not, and refuses one out of sight", () => {
  const c = cast(),
    all = Object.values(c);
  // This player cannot open the guard's sheet, as with any NPC the GC has not shared.
  assert.equal(c.guard.actor.testUserPermission(), false);
  const read = (key, uuid) =>
    rollPipeline.read({ dialog: "skill", actor: c.hero.actor, key }, { tauntOpponentUuid: uuid });
  for (const key of ["manipulate", "senseMotive"]) {
    view(all, { combat: fight(all) });
    const content = tauntContent(key, c.hero.actor);
    assert.match(content, /<option value="Actor\.guard">Guard<\/option>/, "by token name, without the sheet");
    assert.doesNotMatch(content, /Sniper|Lurker|Ally|Hero/);
    assert.match(content, /Only characters you can see on the map are listed\./);
    assert.deepEqual(read(key, "Actor.guard"), { tauntOpponentUuid: "Actor.guard", tauntOpponentName: "Guard" });
    assert.equal(read(key, "").tauntOpponentName, undefined, "with nobody chosen the roll itself asks for one");
    assert.throws(() => read(key, "Actor.sniper"), /no longer in view/);
    assert.throws(() => read(key, "Actor.lurker"), /no longer in view/);
    assert.throws(() => read(key, "Actor.ally"), /no longer in view/, "a readable sheet does not stand in for sight");
    assert.throws(() => read(key, "Actor.hero"), /no longer in view/, "never the character itself");
    // Targeted on the map as well, the guard is still listed once.
    view(all, { combat: fight(all), targets: [c.guard] });
    assert.equal(tauntContent(key, c.hero.actor).match(/Actor\.guard/g).length, 1);
  }

  // The GC may name anyone: the scene's characters, then the rest of the world.
  const away = piece("away", 0, { name: "Away" }).actor;
  view(all, { gm: true, actors: [...all.map(p => p.actor), away] });
  const forGC = tauntContent("manipulate", c.hero.actor);
  for (const name of ["Guard", "Sniper", "Lurker", "Ally", "Away \\(sheet\\) \\(not on the scene\\)"])
    assert.match(forGC, new RegExp(`>${name}<`));
  assert.doesNotMatch(forGC, /Guard \(sheet\)/, "a character on the scene is listed once, by its token");
  assert.doesNotMatch(forGC, /Only characters you can see/);
  // The picker's note is not part of the name the roll records.
  assert.deepEqual(read("manipulate", "Actor.away"), {
    tauntOpponentUuid: "Actor.away",
    tauntOpponentName: "Away (sheet)"
  });
  assert.equal(tauntContent("notice", c.hero.actor), "", "no other skill has the section");
});

test("a quick attack does not roll at a target that has gone out of the player's sight", async () => {
  const { quickAttackHasTarget, quickAttackOptions } = await import("../module/apps/remembered-choices.mjs");
  const c = cast();
  view([c.hero, c.guard, c.sniper], { targets: [c.guard] });
  assert.equal(quickAttackHasTarget(c.hero.actor), true);
  assert.equal(quickAttackOptions(c.hero.actor, { id: "w", system: {} }).quickEntered.targetActorUuid, "Actor.guard");

  view([c.hero, c.guard, c.sniper], { targets: [c.sniper] });
  assert.equal(quickAttackHasTarget(c.hero.actor), false, "the dialog opens instead");
  const entered = quickAttackOptions(c.hero.actor, { id: "w", system: {} }).quickEntered;
  assert.equal(entered.targetActorUuid, undefined);
  assert.equal(entered.distanceFeet, undefined);

  view([c.hero, c.guard, c.sniper], { gm: true, targets: [c.sniper] });
  assert.equal(quickAttackHasTarget(c.hero.actor), true, "the GC's quick attack is unchanged");
});

/**
 * A Main tab dialog run by the hero, a player in a started combat on its own Initiative Count. The dialog's markup is
 * captured and `answer` given back, as if the player chose it.
 */
async function mainTabDialog(declare, c, all, answer, { gm = false, actors } = {}) {
  view(all, { gm, combat: { ...fight(all), id: "fight", round: 2, turn: 0 }, ...(actors ? { actors } : {}) });
  const posted = [],
    saved = [foundry.applications.api.DialogV2.input, foundry.utils.randomID, globalThis.ChatMessage];
  let markup = "";
  foundry.applications.api.DialogV2.input = async options => {
    markup = options.content;
    return answer;
  };
  foundry.utils.randomID = () => "rid";
  globalThis.ChatMessage = { create: data => (posted.push(data.content), data), getSpeaker: () => ({}) };
  game.messages = [];
  const hero = c.hero.actor;
  hero.system = { activeFeatNames: ["Snake Strike", "Dueling Basics"] };
  hero.items = Object.assign([{ id: "knife", uuid: "Actor.hero.Item.knife", type: "weapon", name: "Knife" }], {
    get(id) {
      return this.find(i => i.id === id);
    }
  });
  hero.participatingCombat = game.combat;
  game.combat.turns.forEach((t, i) => (t.id = `cb${i}`));
  hero.update = async () => hero;
  try {
    await declare(hero, {});
    return { markup, posted, refusal: null };
  } catch (error) {
    // Only the dialog's own refusal is an answer; anything else fails the test.
    if (!(error instanceof Refusal)) throw error;
    return { markup, posted, refusal: error.message };
  } finally {
    [foundry.applications.api.DialogV2.input, foundry.utils.randomID, globalThis.ChatMessage] = saved;
  }
}

test("Snake Strike and Dueling Basics list opponents in sight by token name, sheet readable or not", async () => {
  const { declareSnakeStrike } = await import("../module/apps/snake-strike.mjs");
  const { declareDuelingBasics } = await import("../module/apps/dueling-basics.mjs");
  const dialogs = [
    [
      declareSnakeStrike,
      uuid => ({ targetUuid: uuid, weaponId: "knife" }),
      /out-feints Guard/,
      // Snake Strike needs an opponent: one not listed is refused.
      out => assert.match(out.refusal ?? "", /Choose the opponent/)
    ],
    [
      declareDuelingBasics,
      uuid => ({ opponentUuid: uuid, confirmed: true }),
      /\+2 dodge against Guard’s attacks/,
      // Dueling Basics without a listed opponent falls back to +1 against all attacks.
      out => assert.match(out.posted.at(-1) ?? "", /^Dueling Basics: \+1 dodge against all attacks/)
    ]
  ];
  for (const [declare, answer, posts, notTaken] of dialogs) {
    const c = cast(),
      all = Object.values(c);
    // This player cannot open the guard's sheet, as with any NPC the GC has not shared.
    assert.equal(c.guard.actor.testUserPermission(), false);
    const shown = await mainTabDialog(declare, c, all, answer("Actor.guard"));
    assert.match(shown.markup, /<option value="Actor\.guard">Guard<\/option>/, `${declare.name}: by token name`);
    assert.doesNotMatch(shown.markup, /Sniper|Lurker|Ally|Hero/, `${declare.name}: nobody out of sight, nor itself`);
    assert.match(shown.markup, /Only characters you can see on the map are listed\./);
    assert.equal(shown.refusal, null, `${declare.name}: ${shown.refusal}`);
    assert.match(shown.posted.at(-1), posts, "the chat line names the token, not the sheet");

    // A character out of sight, even one whose sheet the player can open, is not taken.
    for (const uuid of ["Actor.sniper", "Actor.ally", "Actor.hero"]) {
      const c2 = cast(),
        out = await mainTabDialog(declare, c2, Object.values(c2), answer(uuid));
      notTaken(out);
      assert.doesNotMatch(out.posted.join(" "), /Sniper|Ally|Hero/, `${declare.name}: ${uuid} is not taken`);
    }

    // The GC may name anyone: the scene's characters, then the rest of the world.
    const c3 = cast(),
      all3 = Object.values(c3),
      away = piece("away", 0, { name: "Away" }).actor,
      forGC = await mainTabDialog(declare, c3, all3, null, { gm: true, actors: [...all3.map(p => p.actor), away] });
    for (const name of ["Guard", "Sniper", "Lurker", "Ally", "Away \\(sheet\\) \\(not on the scene\\)"])
      assert.match(forGC.markup, new RegExp(`>${name}<`), `${declare.name} for the GC: ${name}`);
    assert.doesNotMatch(forGC.markup, /Only characters you can see/);
  }
});

/**
 * Gunslinger's Eye as the hero's player (or the GC) uses it. The guard's numbers are on a sheet this player cannot
 * open; every read of them is counted, so a test can say whose client read them. `answers` are given back to the
 * dialogs in turn: the picker first, then (for the GC) the review. `run` replaces the player's own action, to call
 * the GC's side directly as a player's request reaches it.
 */
async function sizeUp(c, all, { gm = false, gc = undefined, answers = [], uses = 1, run = null, history = {} } = {}) {
  view(all, { gm, combat: fight(all) });
  const posted = [],
    asked = [],
    markups = [],
    spent = [],
    updates = [],
    reads = [],
    saved = [
      foundry.applications.api.DialogV2.input,
      globalThis.ChatMessage,
      foundry.utils.randomID,
      globalThis.fromUuid
    ];
  foundry.utils.randomID = () => "rid";
  for (const p of all) {
    p.actor.documentName = "Actor";
    // A sheet this player may read is still not theirs: only the hero is.
    const readable = p.actor.testUserPermission;
    if (p !== c.hero) p.actor.testUserPermission = (user, level) => level !== "OWNER" && readable(user, level);
  }
  globalThis.fromUuid = async uuid => all.find(p => p.actor.uuid === uuid)?.actor ?? null;
  const guard = c.guard.actor,
    numbers = {
      attack: { ranged: 7 },
      initiative: { total: 5 },
      activeFeatSelections: [{ name: "Snap Shot", tree: "Ranged Combat" }]
    };
  // Only the three numbers count; a picker may still look at whether the guard is down.
  const secret = new Set(["attack", "initiative", "activeFeatSelections"]);
  Object.defineProperty(guard, "system", {
    configurable: true,
    value: new Proxy(numbers, {
      get(target, key) {
        if (secret.has(key)) reads.push(game.user.isGM ? "gc" : "player");
        return target[key];
      }
    })
  });
  foundry.applications.api.DialogV2.input = async options => {
    markups.push(options.content);
    const next = answers.shift() ?? null;
    return typeof next === "function" ? next() : next;
  };
  globalThis.ChatMessage = {
    create: data => (posted.push(data), data),
    getSpeaker: () => ({}),
    getWhisperRecipients: () => [{ id: "gc" }]
  };
  game.user.id = gm ? "gc" : "p1";
  game.user.name = gm ? "GC" : "Pat";
  game.user.can = () => true;
  game.users = {
    get: id => ({ id, isGM: id === "gc" }),
    activeGM:
      gc === null
        ? null
        : { id: "gc", query: async (name, payload) => (asked.push({ name, payload }), gc ?? { value: null }) }
  };
  const hero = c.hero.actor;
  hero.system = { activeFeatNames: ["Gunslinger's Eye"] };
  hero.flags = { spycraft2: { gunslingersEye: history } };
  hero.usagePeriods = { mission: "m1" };
  hero.limitedUseStatus = [{ id: "gunslingersEye", remaining: uses }];
  hero.useLimitedAbility = async (id, perform) => (spent.push(id), perform());
  hero.update = async data => (updates.push(data), hero);
  hero.testUserPermission = (user, level) => level === "OWNER" && ["p1", "gc"].includes(user?.id);
  const { useGunslingersEye } = await import("../module/apps/gunslinger.mjs");
  const result = { posted, asked, markups, spent, updates, reads, refusal: null, value: undefined };
  try {
    result.value = await (run ? run(hero) : useGunslingersEye(hero, {}));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    result.refusal = error.message;
  } finally {
    [foundry.applications.api.DialogV2.input, globalThis.ChatMessage, foundry.utils.randomID, globalThis.fromUuid] =
      saved;
    delete guard.system;
    delete game.users;
  }
  return result;
}

test("Gunslinger's Eye: a player names an NPC in view, and the request goes to the GC without the player's client reading it", async () => {
  const c = cast(),
    all = Object.values(c);
  // This player cannot open the guard's sheet, as with any NPC the GC has not shared.
  assert.equal(c.guard.actor.testUserPermission(), false);
  const out = await sizeUp(c, all, { answers: [{ targetUuid: "Actor.guard" }], gc: { value: true } });
  assert.equal(out.refusal, null, out.refusal);
  assert.match(out.markups[0], /<option value="Actor\.guard">Guard<\/option>/, "by token name, without the sheet");
  assert.doesNotMatch(out.markups[0], /Sniper|Lurker|Ally|Hero/);
  assert.match(out.markups[0], /Only characters you can see on the map are listed\./);
  assert.match(out.markups[0], /The GC sees the details first/);
  // The request goes to the GC through the usual request path, naming only who sizes up whom.
  assert.equal(out.asked.length, 1);
  assert.equal(out.asked[0].name, "spycraft2.relay");
  assert.deepEqual(
    { action: out.asked[0].payload.action, ...out.asked[0].payload.data },
    { action: "gunslingersEye", actorUuid: "Actor.hero", targetUuid: "Actor.guard" }
  );
  assert.deepEqual(out.reads, [], "the player's client never reads the NPC's numbers");
  // The GC's client whispers and spends; the player's client does neither.
  assert.deepEqual([out.posted, out.spent, out.updates], [[], [], []]);
  assert.equal(out.value, true);
});

test("Gunslinger's Eye with no GC connected says so, and nothing is read, shown or spent", async () => {
  const c = cast(),
    out = await sizeUp(c, Object.values(c), { answers: [{ targetUuid: "Actor.guard" }], gc: null });
  assert.match(out.refusal ?? "", /No GC is connected/);
  assert.deepEqual([out.posted, out.spent, out.updates, out.reads], [[], [], [], []]);
});

test("Gunslinger's Eye: a GC who declines, a target out of sight or no use left shows the player nothing", async () => {
  const c = cast(),
    declined = await sizeUp(c, Object.values(c), {
      answers: [{ targetUuid: "Actor.guard" }],
      gc: { error: "The GC declined the request." }
    });
  assert.match(declined.refusal ?? "", /declined/);
  assert.deepEqual([declined.posted, declined.spent, declined.updates, declined.reads], [[], [], [], []]);

  const c2 = cast(),
    unseen = await sizeUp(c2, Object.values(c2), { answers: [{ targetUuid: "Actor.sniper" }], gc: { value: true } });
  assert.match(unseen.refusal ?? "", /Choose a character/);
  assert.deepEqual([unseen.asked, unseen.posted, unseen.spent], [[], [], []]);

  const c3 = cast(),
    spentOut = await sizeUp(c3, Object.values(c3), { answers: [{ targetUuid: "Actor.guard" }], uses: 0 });
  assert.match(spentOut.refusal ?? "", /no uses left/i);
  assert.deepEqual([spentOut.asked, spentOut.posted], [[], []], "the GC is not asked for nothing");
});

test("Gunslinger's Eye on the GC's client: the GC sees the numbers, keeps the paid-for ones hidden, and whispers the rest", async () => {
  const c = cast(),
    all = Object.values(c);
  const out = await sizeUp(c, all, {
    gm: true,
    answers: [{ targetUuid: "Actor.guard" }, { hideRangedAttack: true, hideInitiative: false, hideRangedFeats: false }]
  });
  assert.equal(out.refusal, null, out.refusal);
  for (const name of ["Guard", "Sniper", "Lurker", "Ally"]) assert.match(out.markups[0], new RegExp(`>${name}<`));
  assert.doesNotMatch(out.markups[0], /The GC sees the details first/, "no such note for the GC");
  // The review shows the GC the three numbers, each with its own choice to keep it hidden.
  const review = out.markups[1];
  assert.match(review, /Hero sizes up Guard/);
  for (const field of ["hideRangedAttack", "hideInitiative", "hideRangedFeats"])
    assert.match(review, new RegExp(`name="${field}"`));
  assert.match(review, /Ranged attack bonus \(\+7\)/);
  assert.ok(out.reads.length > 0 && out.reads.every(who => who === "gc"));
  const note = out.posted.at(-1);
  assert.deepEqual(note.whisper, ["gc"]);
  assert.match(
    note.content,
    /Gunslinger&#x27;s Eye on Guard: ranged attack bonus hidden, Initiative bonus 5, 1 Ranged Combat feats/
  );
  assert.match(note.content, /1 action die/);
  assert.deepEqual(out.spent, ["gunslingersEye"]);
  assert.deepEqual(out.updates, [{ "flags.spycraft2.gunslingersEye.m1": ["Actor.guard"] }]);

  // The GC closes the review: nothing is whispered and the use is not spent.
  const c2 = cast(),
    closed = await sizeUp(c2, Object.values(c2), { gm: true, answers: [{ targetUuid: "Actor.guard" }, null] });
  assert.deepEqual([closed.posted, closed.spent, closed.updates], [[], [], []]);
  assert.equal(closed.value, null);
});

test("Gunslinger's Eye: the GC's client checks a player's request itself, and whispers to that player", async () => {
  const { sizeUpForGC } = await import("../module/apps/gunslinger.mjs");
  const pat = { id: "p1", name: "Pat", isGM: false },
    ask =
      (data = {}) =>
      hero =>
        sizeUpForGC({ actorUuid: hero.uuid, targetUuid: "Actor.guard", ...data }, pat);

  // As a request from Pat reaches it: whispered to Pat and the GC, by the name the GC knows the target by.
  const c = cast(),
    out = await sizeUp(c, Object.values(c), {
      gm: true,
      run: ask({ targetName: "Someone else" }),
      answers: [{ hideRangedAttack: false, hideInitiative: false, hideRangedFeats: false }]
    });
  assert.equal(out.refusal, null, out.refusal);
  assert.match(out.markups[0], /Hero sizes up Guard/);
  assert.doesNotMatch(out.markups[0], /Someone else/, "a name in the request is never shown to the GC");
  const note = out.posted.at(-1);
  assert.deepEqual(note.whisper, ["p1", "gc"]);
  assert.match(
    note.content,
    /^Gunslinger&#x27;s Eye on Guard: ranged attack bonus 7, Initiative bonus 5, 1 Ranged Combat feats \(p\.182\)\.$/
  );
  assert.deepEqual(out.spent, ["gunslingersEye"]);

  // Refused before anything is read: not the player's character, no use left, already sized up this mission.
  const refusals = [
    [{ actorUuid: "Actor.ally" }, {}, /does not own/],
    [{}, { uses: 0 }, /no uses left/],
    [{}, { history: { m1: ["Actor.guard"] } }, /already sized up/],
    [{ targetUuid: "Actor.hero" }, {}, /no longer there/]
  ];
  for (const [data, options, reason] of refusals) {
    const c2 = cast(),
      refused = await sizeUp(c2, Object.values(c2), { gm: true, run: ask(data), ...options });
    assert.match(refused.refusal ?? "", reason);
    assert.deepEqual([refused.posted, refused.spent, refused.updates, refused.markups], [[], [], [], []]);
  }

  // Another target sized up while the review was open is kept: the history is read again before it is written.
  const c3 = cast(),
    later = await sizeUp(c3, Object.values(c3), {
      gm: true,
      run: ask(),
      answers: [
        () => {
          c3.hero.actor.flags = { spycraft2: { gunslingersEye: { m1: ["Actor.sniper"] } } };
          return { hideRangedAttack: false, hideInitiative: false, hideRangedFeats: false };
        }
      ]
    });
  assert.equal(later.refusal, null, later.refusal);
  assert.deepEqual(later.updates, [{ "flags.spycraft2.gunslingersEye.m1": ["Actor.sniper", "Actor.guard"] }]);

  // The same target sized up while the review was open: refused, nothing whispered.
  const c4 = cast(),
    twice = await sizeUp(c4, Object.values(c4), {
      gm: true,
      run: ask(),
      answers: [
        () => {
          c4.hero.actor.flags = { spycraft2: { gunslingersEye: { m1: ["Actor.guard"] } } };
          return { hideRangedAttack: false, hideInitiative: false, hideRangedFeats: false };
        }
      ]
    });
  assert.match(twice.refusal ?? "", /already sized up/);
  assert.deepEqual([twice.posted, twice.updates], [[], []]);
});
