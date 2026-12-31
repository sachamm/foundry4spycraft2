import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry, fakeItem } from "./lib/fake-foundry.mjs";
import { SPYCRAFT } from "../module/config.mjs";
import { ActorAttackRolls } from "../module/documents/actor/attack-rolls.mjs";
import { ActorRolls } from "../module/documents/actor/rolls.mjs";
import {
  choiceKey,
  dialogTargetChanged,
  rememberChoices,
  rememberedChoices,
  forgetChoices,
  noteAttackTarget,
  quickAttackOptions,
  quickTargetChanged,
  restoreChoices
} from "../module/apps/remembered-choices.mjs";
import "../module/apps/actor-workflows.mjs";
import "../module/apps/actor-prompts/index.mjs";
import "../module/rolls/index.mjs";

const TestActor = ActorAttackRolls(ActorRolls(class {}));

function makeWeapon(overrides = {}) {
  return fakeItem({
    id: overrides.id ?? "w-pistol",
    name: overrides.name ?? "Service Pistol",
    type: "weapon",
    system: {
      equipped: true,
      damage: "1d10",
      damageType: "lethal",
      proficiency: "handgun",
      weaponCategory: "servicePistol",
      range: 20,
      isMelee: false,
      fireModes: ["single"],
      qualities: "",
      traits: [],
      ...overrides.system
    }
  });
}

function makeActor({ id = "hero", name = "Agent", type = "agent", items = [], flags = {}, system = {} } = {}) {
  const actor = new TestActor();
  actor.id = id;
  actor.uuid = `Actor.${id}`;
  actor.name = name;
  actor.type = type;
  actor.isOwner = true;
  actor.testUserPermission = () => true;
  actor.system = {
    abilities: { str: { mod: 1 }, dex: { mod: 2 }, con: { mod: 0 }, int: { mod: 0 }, wis: { mod: 0 }, cha: { mod: 0 } },
    combat: { bab: 3, melee: 4, ranged: 5, defense: 14, proficiencies: ["handgun", "rifle", "edged", "unarmed"] },
    defense: { total: 14 },
    activeFeatNames: [],
    classOptionSelections: [],
    proficiencies: {
      handgun: { proficient: true },
      rifle: { proficient: true },
      edged: { proficient: true },
      unarmed: { proficient: true }
    },
    conditionContext: {},
    ...system
  };
  actor.statuses = new Set();
  actor.getRollData = () => ({});
  actor.flags = { spycraft2: {}, ...flags };
  actor.getFlag = (scope, key) => actor.flags?.[scope]?.[key];
  actor.items = Object.assign([...items], {
    get: itemId => items.find(i => i.id === itemId) ?? null
  });
  actor.update = async () => actor;
  actor.mentalLeapCombatContext = () => null;
  return actor;
}

function makeToken(actor, { id, x = 0, y = 0, hidden = false, disposition = -1 } = {}) {
  const tok = {
    id: id ?? `tok-${actor.id}`,
    name: actor.name,
    x,
    y,
    width: 1,
    height: 1,
    visible: !hidden,
    actor,
    document: {
      id: id ?? `tok-${actor.id}`,
      uuid: `Scene.s1.Token.${id ?? `tok-${actor.id}`}`,
      x,
      y,
      elevation: 0,
      width: 1,
      height: 1,
      hidden,
      disposition,
      actor
    },
    center: { x: x + 50, y: y + 50 },
    isVisible: !hidden
  };
  actor.token = tok.document;
  actor.getActiveTokens = () => [tok];
  return tok;
}

function setupScene(t, { gm = false, weaponOverrides = {}, actorSystem = {}, dialog } = {}) {
  const world = installFoundry({
    user: { id: gm ? "gm-1" : "player-1", isGM: gm },
    settings: { skipRollDialogs: false },
    ...(dialog ? { dialog } : {})
  });
  t.after(world.restore);

  const weapon = makeWeapon(weaponOverrides);
  const hero = makeActor({ id: "hero", name: "Agent", items: [weapon], system: actorSystem });
  const targetA = makeActor({ id: "tA", name: "Guard Alpha", type: "npc" });
  const targetB = makeActor({ id: "tB", name: "Guard Bravo", type: "npc" });
  const hiddenC = makeActor({ id: "tC", name: "Secret Sniper", type: "npc" });

  const tokHero = makeToken(hero, { id: "tok-hero", x: 0, y: 0, disposition: 1 });
  const tokA = makeToken(targetA, { id: "tok-A", x: 200, y: 0, disposition: -1 });
  const tokB = makeToken(targetB, { id: "tok-B", x: 400, y: 0, disposition: -1 });
  const tokC = makeToken(hiddenC, { id: "tok-C", x: 300, y: 0, hidden: true, disposition: -1 });

  const actors = new Map([
    [hero.uuid, hero],
    [targetA.uuid, targetA],
    [targetB.uuid, targetB],
    [hiddenC.uuid, hiddenC]
  ]);
  globalThis.game.actors = Object.assign([hero, targetA, targetB, hiddenC], {
    get: id => [hero, targetA, targetB, hiddenC].find(a => a.id === id) ?? null
  });
  const prevFromUuidSync = globalThis.fromUuidSync;
  globalThis.fromUuidSync = uuid => actors.get(uuid) ?? null;
  const prevConfig = globalThis.CONFIG;
  globalThis.CONFIG = {
    ...(globalThis.CONFIG ?? {}),
    SPYCRAFT,
    Canvas: { polygonBackends: { sight: { testCollision: () => false } } }
  };
  const prevCanvas = globalThis.canvas;
  globalThis.canvas = {
    ready: true,
    scene: { id: "s1", grid: { size: 100, distance: 5 }, regions: [] },
    grid: {
      size: 100,
      distance: 5,
      measurePath: pts => {
        const dx = Math.abs(pts[1].x - pts[0].x) / 100;
        const dy = Math.abs(pts[1].y - pts[0].y) / 100;
        return { distance: Math.max(dx, dy) * 5 };
      }
    },
    tokens: {
      placeables: [tokHero, tokA, tokB, tokC],
      controlled: [tokHero]
    },
    walls: { placeables: [] }
  };
  const prevRoll = globalThis.Roll;
  const cards = [];
  hero.rollCheck = async (formula, data, check) => {
    const card = {
      id: `card-${cards.length + 1}`,
      flavor: check.flavor ?? "",
      flags: { spycraft2: { attackContext: structuredClone(check.attackContext ?? null) } }
    };
    cards.push(card);
    return card;
  };
  t.after(() => {
    forgetChoices(choiceKey("attack", hero, weapon.id));
    globalThis.fromUuidSync = prevFromUuidSync;
    globalThis.CONFIG = prevConfig;
    globalThis.canvas = prevCanvas;
    globalThis.Roll = prevRoll;
  });
  return { world, hero, weapon, targetA, targetB, hiddenC, tokHero, tokA, tokB, tokC, cards };
}

test("#902 Shift-click rolls straight away at a new target with fresh map measurements and no dialog", async t => {
  const { world, hero, weapon, targetA, targetB, tokB, cards } = setupScene(t);
  noteAttackTarget(hero, weapon, targetA.uuid);
  rememberChoices(choiceKey("attack", hero, weapon.id), {
    attackAction: "standard",
    allOutPenalty: 2,
    unbeatableTargetDamaged: true,
    oneInAMillion: true,
    unknownFutureField: "stale"
  });

  // Switch map target to B (20 ft. away) and Shift-click.
  game.user.targets = new Set([tokB]);
  const opts = quickAttackOptions(hero, weapon);
  assert.equal(opts.askContext, undefined, "new target with valid map measurement must not force dialog");
  assert.equal(opts.quickEntered.targetActorUuid, targetB.uuid);
  assert.equal(opts.quickEntered.distanceFeet, 20);
  assert.equal(opts.quickEntered.allOutPenalty, undefined, "target/situational penalty dropped");
  assert.equal(opts.quickEntered.unbeatableTargetDamaged, undefined, "target state dropped");
  assert.equal(opts.quickEntered.oneInAMillion, undefined, "limited-use ability dropped");
  assert.equal(opts.quickEntered.unknownFutureField, undefined, "unknown field dropped by default");
  assert.equal(opts.quickReused, 1, "only allow-listed attackAction counted as reused");

  const card = await hero.rollAttack(weapon, opts);
  assert.ok(card, "attack rolled immediately against new target B");
  assert.equal(world.dialogs.length, 0, "no dialog opened for new target B");
  assert.equal(cards.length, 1);
  assert.equal(card.flags.spycraft2.attackContext.targetActorUuid, targetB.uuid);
  assert.match(card.flavor, /Quick roll: against Guard Bravo, 20 ft\., 1 choice from your last roll\./);
});

test("#902 allow-listed attacker-weapon choices carry over while every dropped group is stripped on a new target", t => {
  const { hero, weapon, targetA, tokB } = setupScene(t);
  noteAttackTarget(hero, weapon, targetA.uuid);
  const key = choiceKey("attack", hero, weapon.id);
  rememberChoices(key, {
    // Carry-over allow-list (attacker's own weapon use):
    attackAction: "other",
    weaponOperationTime: "full",
    usingIntegralTripod: true,
    stableSurface: true,
    damageConversion: "subdual",
    underwaterGear: true,
    duelingReach: true,
    // Dropped: firearm mode coupled to non-remembered fireAction:
    fireMode: "burst",
    // Dropped: target-specific state booleans:
    unbeatableTargetDamaged: true,
    closedStanceTarget: true,
    coiledLowerReflex: true,
    unarmedTrickFlatFooted: true,
    // Dropped: target/situational tricks and penalties:
    allOutPenalty: 4,
    bullseyePenalty: 2,
    meleeTrick: "flurry",
    boxingTrick: "cross",
    doubleJab: true,
    kick: true,
    kickTrick: "snap",
    unarmedTrick: "vitalize",
    brush: true,
    pummel: true,
    allOrNothing: true,
    noQuarterDice: 2,
    bounceSurfaces: 1,
    indirectFire: true,
    adjustFire: true,
    observerResult: 18,
    autofireMasteryTeamBonus: true,
    // Dropped: limited-use abilities:
    oneInAMillion: true,
    millionDollarSkill: true,
    cunningPlan: true,
    // Dropped: unknown / future fields:
    someFutureTargetOption: "yes"
  });

  game.user.targets = new Set([tokB]);
  const opts = quickAttackOptions(hero, weapon);
  assert.equal(opts.quickEntered.attackAction, "other");
  assert.equal(opts.quickEntered.weaponOperationTime, "full");
  assert.equal(opts.quickEntered.usingIntegralTripod, true);
  assert.equal(opts.quickEntered.stableSurface, true);
  assert.equal(opts.quickEntered.damageConversion, "subdual");
  assert.equal(opts.quickEntered.underwaterGear, true);
  assert.equal(opts.quickEntered.duelingReach, true);
  assert.equal(opts.quickReused, 7);

  for (const dropped of [
    "fireMode",
    "unbeatableTargetDamaged",
    "closedStanceTarget",
    "coiledLowerReflex",
    "unarmedTrickFlatFooted",
    "allOutPenalty",
    "bullseyePenalty",
    "meleeTrick",
    "boxingTrick",
    "doubleJab",
    "kick",
    "kickTrick",
    "unarmedTrick",
    "brush",
    "pummel",
    "allOrNothing",
    "noQuarterDice",
    "bounceSurfaces",
    "indirectFire",
    "adjustFire",
    "observerResult",
    "autofireMasteryTeamBonus",
    "oneInAMillion",
    "millionDollarSkill",
    "cunningPlan",
    "someFutureTargetOption"
  ]) {
    assert.equal(opts.quickEntered[dropped], undefined, `${dropped} must be dropped on a new target`);
  }
});

test("#902 A -> B -> B and A -> B -> A never resurrect dropped choices", async t => {
  const { hero, weapon, targetA, tokA, tokB } = setupScene(t);
  const key = choiceKey("attack", hero, weapon.id);
  noteAttackTarget(hero, weapon, targetA.uuid);
  rememberChoices(key, {
    damageConversion: "subdual",
    allOutPenalty: 3,
    unbeatableTargetDamaged: true
  });

  // Shift-click B: drops allOutPenalty & unbeatableTargetDamaged, rolls, prunes memory.
  game.user.targets = new Set([tokB]);
  const optsB1 = quickAttackOptions(hero, weapon);
  assert.ok(await hero.rollAttack(weapon, optsB1));
  assert.deepEqual(rememberedChoices(key), { damageConversion: "subdual" });

  // Second Shift-click on B (same target): dropped choices stay gone.
  const optsB2 = quickAttackOptions(hero, weapon);
  assert.equal(optsB2.quickEntered.damageConversion, "subdual");
  assert.equal(optsB2.quickEntered.allOutPenalty, undefined);
  assert.equal(optsB2.quickEntered.unbeatableTargetDamaged, undefined);

  // Switch back to A (A -> B -> A): dropped choices do not return; distance re-measures for A (10 ft.).
  game.user.targets = new Set([tokA]);
  assert.equal(quickTargetChanged(hero, weapon, targetA.uuid), true);
  const optsA2 = quickAttackOptions(hero, weapon);
  assert.equal(optsA2.quickEntered.targetActorUuid, targetA.uuid);
  assert.equal(optsA2.quickEntered.distanceFeet, 10);
  assert.equal(optsA2.quickEntered.damageConversion, "subdual");
  assert.equal(optsA2.quickEntered.allOutPenalty, undefined);
  assert.equal(optsA2.quickEntered.unbeatableTargetDamaged, undefined);
  assert.ok(await hero.rollAttack(weapon, optsA2));
});

test("#902 selectable-fire Burst/Autofire weapon rolls a clean Standard Attack on a new target", async t => {
  const { world, hero, weapon, targetA, tokB } = setupScene(t, {
    weaponOverrides: {
      id: "w-rifle",
      name: "Assault Rifle",
      system: {
        equipped: true,
        damage: "2d6",
        damageType: "lethal",
        proficiency: "rifle",
        weaponCategory: "assaultRifle",
        range: 50,
        isMelee: false,
        fireModes: ["single", "burst", "auto"],
        qualities: "",
        traits: []
      }
    }
  });
  noteAttackTarget(hero, weapon, targetA.uuid);
  rememberChoices(choiceKey("attack", hero, weapon.id), {
    attackAction: "standard",
    fireMode: "burst",
    autofireMasteryTeamBonus: true
  });

  game.user.targets = new Set([tokB]);
  const opts = quickAttackOptions(hero, weapon);
  assert.equal(opts.quickEntered.fireMode, undefined, "fireMode dropped on new target");
  assert.equal(opts.quickEntered.autofireMasteryTeamBonus, undefined);
  const card = await hero.rollAttack(weapon, opts);
  assert.ok(card, "selectable-fire rifle rolls Standard Attack cleanly on new target");
  assert.equal(world.dialogs.length, 0);
});

test("#902 hidden target stays 'the target' in quickAssumed with no name leaked", async t => {
  const { hero, weapon, targetA, tokC } = setupScene(t, { gm: true });
  noteAttackTarget(hero, weapon, targetA.uuid);
  game.user.targets = new Set([tokC]);
  const opts = quickAttackOptions(hero, weapon);
  const card = await hero.rollAttack(weapon, opts);
  assert.ok(card);
  assert.match(card.flavor, /Quick roll: against the target, 15 ft\./);
  assert.equal(card.flavor.includes("Secret Sniper"), false, "hidden target name must not appear in card flavor");
  assert.equal(
    JSON.stringify(card.flags.spycraft2).includes("Secret Sniper"),
    false,
    "hidden target name must not appear in card flags"
  );
  assert.equal(card.flags.spycraft2.attackContext.targetNameHidden, true);
});

test("#902 no single target (0 or 2 targets) opens dialog with a short reason and does not prefill old target choices", async t => {
  const { world, hero, weapon, targetA, tokA, tokB } = setupScene(t);
  noteAttackTarget(hero, weapon, targetA.uuid);
  const key = choiceKey("attack", hero, weapon.id);
  rememberChoices(key, {
    damageConversion: "subdual",
    allOutPenalty: 2,
    unbeatableTargetDamaged: true
  });

  // Two targets (multi-target) -> askContext: true + short notice + filtered quickEntered.
  game.user.targets = new Set([tokA, tokB]);
  const opts = quickAttackOptions(hero, weapon);
  assert.equal(opts.askContext, true);
  assert.equal(opts.quickNoTarget, true);
  assert.equal(opts.quickEntered.damageConversion, "subdual");
  assert.equal(opts.quickEntered.allOutPenalty, undefined, "no-target quickEntered drops old target penalty");
  assert.equal(opts.quickEntered.unbeatableTargetDamaged, undefined, "no-target quickEntered drops old target state");
  assert.equal(
    dialogTargetChanged(hero, weapon, "", { fromQuickFallback: true }),
    true,
    "quick no-target fallback filters dialog restore"
  );
  assert.equal(
    dialogTargetChanged(hero, weapon, "", { fromQuickFallback: false }),
    false,
    "plain-click dialog with no map target keeps full remembered choices"
  );
  await hero.rollAttack(weapon, opts);
  assert.ok(world.dialogs.length >= 1, "dialog opened for multi-target");
  assert.ok(
    world.notices.some(n => /No single target/i.test(n.message)),
    "short reason notice shown for multi-target"
  );
});

test("#902 unknown cover opens dialog with a short reason; out of reach stops player and asks GC; Game Hunter opens dialog", async t => {
  // 1. Unknown cover -> askContext + quickBlockedByUnknown + short notice.
  {
    const { world, hero, weapon, targetA, tokB } = setupScene(t);
    noteAttackTarget(hero, weapon, targetA.uuid);
    globalThis.CONFIG = { SPYCRAFT, Canvas: { polygonBackends: { sight: {} } } };
    game.user.targets = new Set([tokB]);
    const opts = quickAttackOptions(hero, weapon);
    assert.equal(opts.askContext, true);
    assert.equal(opts.quickBlockedByUnknown, true);
    await hero.rollAttack(weapon, opts);
    assert.ok(world.dialogs.length >= 1, "dialog opened for unknown cover");
    assert.ok(
      world.notices.some(n => /cover could not be measured/i.test(n.message)),
      "short reason notice shown for unknown cover"
    );
  }

  // 2. Out of reach (melee) -> player refused with out-of-reach reason (never rolls).
  {
    const { world, hero, weapon, targetA, tokB, cards } = setupScene(t, {
      gm: false,
      weaponOverrides: {
        id: "w-knife",
        name: "Combat Knife",
        system: {
          equipped: true,
          damage: "1d6",
          damageType: "lethal",
          proficiency: "edged",
          range: 0,
          isMelee: true,
          qualities: "",
          traits: []
        }
      }
    });
    noteAttackTarget(hero, weapon, targetA.uuid);
    game.user.targets = new Set([tokB]);
    const opts = quickAttackOptions(hero, weapon);
    const res = await hero.rollAttack(weapon, opts);
    assert.equal(res, false);
    assert.equal(cards.length, 0);
    assert.ok(
      world.notices.some(n => /beyond the 5 ft\. Reach/i.test(n.message)),
      "player receives out-of-reach reason"
    );
  }

  // 3. Required confirmation (CQB Mastery with unmeasured distance -> opens dialog with a short reason).
  {
    const { world, hero, weapon, tokA, cards } = setupScene(t, {
      actorSystem: { activeFeatNames: ["CQB Mastery"] }
    });
    // Without map distance (canvas not ready), CQB requires distance + opponent confirmation in the dialog.
    globalThis.canvas.ready = false;
    noteAttackTarget(hero, weapon, "Actor.someoneElse");
    game.user.targets = new Set([tokA]);
    const opts = quickAttackOptions(hero, weapon);
    const res = await hero.rollAttack(weapon, opts);
    assert.equal(res, null);
    assert.equal(cards.length, 0);
    assert.ok(world.dialogs.length >= 1, "dialog opened for required CQB confirmation");
    assert.ok(
      world.notices.some(n => /quick roll needs more detail/i.test(n.message)),
      "short reason notice shown when required confirmation is missing"
    );
  }
});

test("#902 quickTargetSettled rolls once without opening a second review and still prunes old target choices", async t => {
  const { world, hero, weapon, targetA, tokB, cards } = setupScene(t, { gm: true });
  const key = choiceKey("attack", hero, weapon.id);
  noteAttackTarget(hero, weapon, targetA.uuid);
  rememberChoices(key, { damageConversion: "subdual", allOutPenalty: 2 });
  game.user.targets = new Set([tokB]);
  const opts = quickAttackOptions(hero, weapon);
  const card = await hero.rollAttack(weapon, { ...opts, quickTargetSettled: true });
  assert.ok(card);
  assert.equal(world.dialogs.length, 0);
  assert.equal(cards.length, 1);
  assert.deepEqual(
    rememberedChoices(key),
    { damageConversion: "subdual" },
    "settled new-target quick roll still prunes dropped choices"
  );
});

test("#902 restoreChoices with allowKeys filters out old target choices in dialog fallback", () => {
  const key = "attack:Actor.hero:w-test";
  rememberChoices(key, {
    damageConversion: "subdual",
    allOutPenalty: 3,
    unbeatableTargetDamaged: true
  });
  const fields = {
    damageConversion: {
      name: "damageConversion",
      type: "select-one",
      tagName: "SELECT",
      value: "lethal",
      options: [
        { value: "lethal", textContent: "Lethal" },
        { value: "subdual", textContent: "Subdual" }
      ],
      selectedOptions: [{ textContent: "Subdual" }],
      closest: () => null,
      getAttribute: () => "",
      dispatchEvent: () => {}
    },
    allOutPenalty: {
      name: "allOutPenalty",
      type: "number",
      tagName: "INPUT",
      value: "0",
      closest: () => null,
      getAttribute: () => "",
      dispatchEvent: () => {}
    },
    unbeatableTargetDamaged: {
      name: "unbeatableTargetDamaged",
      type: "checkbox",
      tagName: "INPUT",
      checked: false,
      closest: () => null,
      getAttribute: () => "",
      dispatchEvent: () => {}
    }
  };
  const fakeDoc = {
    createElement: tag => ({
      tagName: tag.toUpperCase(),
      className: "",
      dataset: {},
      children: [],
      append(...nodes) {
        this.children.push(...nodes);
      },
      addEventListener() {}
    })
  };
  const prevDoc = globalThis.document;
  const prevCSS = globalThis.CSS;
  globalThis.document = fakeDoc;
  globalThis.CSS = { escape: s => s };
  try {
    const form = {
      querySelector: sel => {
        const m = sel.match(/^\[name="([^"]+)"\]$/);
        return m ? (fields[m[1]] ?? null) : null;
      },
      prepend() {}
    };
    const count = restoreChoices(key, form, { allowKeys: new Set(["damageConversion"]) });
    assert.equal(count, 1);
    assert.equal(fields.damageConversion.value, "subdual");
    assert.equal(fields.allOutPenalty.value, "0", "old target penalty not prefilled");
    assert.equal(fields.unbeatableTargetDamaged.checked, false, "old target state not prefilled");
  } finally {
    forgetChoices(key);
    globalThis.document = prevDoc;
    globalThis.CSS = prevCSS;
  }
});

test("#902 dialog fallback after Shift-click keeps freshly submitted choices for the new target", async t => {
  let targetBUuid = "";
  const { hero, weapon, targetA, targetB, tokB, cards } = setupScene(t, {
    actorSystem: { activeFeatNames: ["CQB Mastery"] },
    dialog: async () => ({
      targetActorUuid: targetBUuid,
      distanceFeet: 10,
      targetOpponentConfirmed: true,
      attackAction: "standard",
      fireMode: "single"
    })
  });
  targetBUuid = targetB.uuid;
  const key = choiceKey("attack", hero, weapon.id);
  noteAttackTarget(hero, weapon, targetA.uuid);
  rememberChoices(key, { attackAction: "standard", fireMode: "burst" });

  // Canvas unavailable -> Shift-click on new target B falls back to the attack dialog.
  globalThis.canvas.ready = false;
  game.user.targets = new Set([tokB]);

  const opts = quickAttackOptions(hero, weapon);
  const card = await hero.rollAttack(weapon, opts);
  assert.ok(card, "attack rolled after dialog submission");
  assert.equal(cards.length, 1);
  assert.deepEqual(
    rememberedChoices(key),
    { attackAction: "standard", fireMode: "single" },
    "freshly submitted choices for target B must not be pruned by quickNewTargetCommitted"
  );
});

test("#902 Agent sheet and NPC sheet Shift-click with no single target pass quickNoTarget and emit one notice", async t => {
  const { world, hero, weapon, targetA, tokA, tokB } = setupScene(t);
  class StubSheet {}
  globalThis.foundry.applications.api.HandlebarsApplicationMixin ??= Base => Base;
  globalThis.foundry.applications.api.ApplicationV2 ??= StubSheet;
  globalThis.foundry.applications.sheets ??= { ActorSheetV2: StubSheet, ItemSheetV2: StubSheet };
  const { SpycraftAgentSheet, SpycraftNpcSheet } = await import("../module/sheets/actor-sheet.mjs");
  const key = choiceKey("attack", hero, weapon.id);
  noteAttackTarget(hero, weapon, targetA.uuid);
  rememberChoices(key, { damageConversion: "subdual", allOutPenalty: 3 });

  game.user.targets = new Set([tokA, tokB]);
  const received = [];
  const origRollAttack = hero.rollAttack.bind(hero);
  hero.rollAttack = async (item, options, commit) => {
    received.push(options);
    return origRollAttack(item, options, commit);
  };

  const fakeSheet = {
    actor: hero,
    _item: () => weapon,
    _roundCombatant: () => null,
    commitHudAttack: (_cost, post) => post()
  };

  // Agent sheet (also used by Token HUD run("rollAttack"))
  world.notices.length = 0;
  await SpycraftAgentSheet.DEFAULT_OPTIONS.actions.rollAttack.call(fakeSheet, { shiftKey: true }, {});
  assert.equal(received.at(-1)?.quickNoTarget, true, "Agent sheet passes quickNoTarget: true");
  assert.equal(received.at(-1)?.askContext, true, "Agent sheet opens dialog");
  assert.equal(
    world.notices.filter(n => /No single target/i.test(n.message)).length,
    1,
    "Agent sheet emits exactly one No single target notice"
  );

  // NPC sheet
  world.notices.length = 0;
  await SpycraftNpcSheet.DEFAULT_OPTIONS.actions.rollAttack.call(fakeSheet, { shiftKey: true }, {});
  assert.equal(received.at(-1)?.quickNoTarget, true, "NPC sheet passes quickNoTarget: true");
  assert.equal(received.at(-1)?.askContext, true, "NPC sheet opens dialog");
  assert.equal(
    world.notices.filter(n => /No single target/i.test(n.message)).length,
    1,
    "NPC sheet emits exactly one No single target notice"
  );
});

test("#896 quick attacks use tracked Brace over remembered surface and respect opting out", async t => {
  const { hero, weapon, tokA, world } = setupScene(t);
  game.user.targets = new Set([tokA]);
  game.combat = { started: true, id: "fight" };
  hero.flags.spycraft2.brace = { combatId: "fight", weaponId: weapon.id, surface: true };
  rememberChoices(choiceKey("attack", hero, weapon.id), { stableSurface: false });
  const opts = quickAttackOptions(hero, weapon);
  assert.equal(opts.quickEntered.stableSurface, false);
  const shot = await hero.rollAttack(weapon, opts);
  assert.equal(shot.flags.spycraft2.attackContext.braceBonus, 1);
  const declined = await hero.rollAttack(weapon, { ...opts, braced: false });
  assert.equal(declined.flags.spycraft2.attackContext.braced, false);
  assert.equal(world.dialogs.length, 0);
});

test("#896 opening the attack dialog restores the tracked surface after old choices", async t => {
  const { restoreAttackChoices } = await import("../module/apps/actor-prompts/attack-rolls.mjs");
  const { hero, weapon, targetA } = setupScene(t);
  game.combat = { started: true, id: "fight" };
  hero.flags.spycraft2.brace = { combatId: "fight", weaponId: weapon.id, surface: true };
  rememberChoices(choiceKey("attack", hero, weapon.id), { stableSurface: false });
  const prev = { document: globalThis.document, CSS: globalThis.CSS };
  t.after(() => Object.assign(globalThis, prev));
  globalThis.CSS = { escape: s => s };
  globalThis.document = { createElement: () => ({ dataset: {}, append() {}, addEventListener() {} }) };
  const surface = {
    name: "stableSurface",
    type: "checkbox",
    checked: true,
    closest: () => null,
    getAttribute: () => "",
    dispatchEvent() {}
  };
  const brace = { checked: true };
  const root = {
    querySelector: s => (s.includes("stableSurface") ? surface : s.includes("braced") ? brace : null),
    prepend() {}
  };
  restoreAttackChoices(root, hero, weapon, {}, targetA.uuid);
  assert.equal(surface.checked, true);
  assert.equal(brace.checked, true);
  restoreAttackChoices(root, hero, weapon, { stableSurface: false, braced: false }, targetA.uuid);
  assert.equal(surface.checked, false);
  assert.equal(brace.checked, false);
});
