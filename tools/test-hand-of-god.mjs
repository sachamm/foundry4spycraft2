import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";
await import("./fixtures/fatigue-actor.mjs");
const { SpycraftActor } = await import("../module/documents/actor.mjs");
const { rollPipeline } = await import("../module/rules/roll-pipeline.mjs");
const { handOfGodSpec } = await import("../module/rules/hand-of-god.mjs");
const { Refusal } = await import("../module/error-notices.mjs");
await import("../module/apps/hand-of-god.mjs");

foundry.utils.escapeHTML = escapeHTML;
ui.notifications.warn = () => null;

async function applyPatch(patch) {
  for (const [path, value] of Object.entries(patch)) {
    const keys = path.split(".");
    let o = this;
    for (const key of keys.slice(0, -1)) o = o[key] ??= {};
    const key = keys.at(-1);
    if (key.startsWith("-=")) delete o[key.slice(2)];
    else o[key] = structuredClone(value);
  }
}

/** A resolved miss on a Spirit Supremacy owner in Total Defense, using the real limited-use bookkeeping. */
function scene(rollDamage) {
  game.user = { id: "gc", isGM: true };
  const notes = [],
    rolls = [];
  globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => (notes.push(data.content), data) };
  const system = {
    activeFeatNames: ["Spirit Supremacy"],
    totalDefenseState: { active: true },
    conditionContext: {},
    wounds: { value: 4 },
    vitality: { value: 4 },
    actionDice: { value: 0 },
    resourceUses: {}
  };
  system.limitedUses = [{ cost: 0, ...handOfGodSpec(system) }];
  const target = {
      uuid: "Actor.monk",
      name: "Monk",
      type: "agent",
      isOwner: true,
      flags: {},
      system,
      actionDiceFundingSystem: system,
      usagePeriods: { round: "Combat.c:1", combat: "Combat.c", scene: "scene" },
      participatingCombat: { id: "c", started: true, round: 1 },
      update: applyPatch,
      useLimitedAbility: SpycraftActor.prototype.useLimitedAbility
    },
    weapon = { uuid: "Actor.foe.Item.fist" },
    message = {
      isOwner: true,
      update: applyPatch,
      flags: {
        spycraft2: {
          checkKind: "attack",
          resolved: true,
          successConfirmed: false,
          weaponUuid: weapon.uuid,
          attackContext: { targetActorUuid: target.uuid }
        }
      }
    },
    actor = {
      uuid: "Actor.foe",
      name: "Foe",
      system: {},
      async rollDamage(item, options) {
        rolls.push(item);
        return rollDamage(options);
      }
    };
  globalThis.fromUuidSync = uuid => [target, weapon].find(doc => doc.uuid === uuid) ?? null;
  const control = () =>
    (
      rollPipeline.chatControls({
        message,
        check: message.flags.spycraft2,
        actor,
        user: game.user,
        checkKind: "attack"
      }) ?? []
    ).find(c => c.label === "Hand of God");
  return { target, message, notes, rolls, control };
}

/** The card, the chat and the use are as they were before the press. */
function assertUntouched({ target, message, notes, control }) {
  assert.equal(message.flags.spycraft2.handOfGod, undefined, "the card carries no mark");
  assert.deepEqual(notes, [], "no note says the attacker suffered damage");
  assert.equal(target.system.resourceUses.handOfGod, undefined, "the use was given back");
  assert.ok(control(), "the button is offered again");
}

test("a cancelled or refused Hand of God damage roll leaves the card, the chat and the use alone", async () => {
  for (const nothing of [null, false]) {
    const s = scene(async () => nothing);
    assert.equal(await s.control().run(), null);
    assertUntouched(s);
  }
});

test("a Hand of God damage roll that throws leaves the card, the chat and the use alone", async () => {
  const s = scene(async () => {
    throw new Error("dice service down");
  });
  await assert.rejects(s.control().run(), /dice service down/);
  assertUntouched(s);
});

test("a completed Hand of God roll marks the card, posts its note and spends the use", async () => {
  const card = { uuid: "ChatMessage.damage" },
    s = scene(async () => card);
  assert.equal(await s.control().run(), card);
  assert.equal(s.message.flags.spycraft2.handOfGod, "Actor.monk");
  assert.equal(s.notes.length, 1);
  assert.match(s.notes[0], /suffers the attack’s damage/);
  assert.equal(s.target.system.resourceUses.handOfGod.used, 1);
  assert.equal(s.control(), undefined);
});

test("two quick presses use the card once, even when the round moves on between them", async () => {
  const s = scene(async () => {
      s.target.usagePeriods.round = "Combat.c:2";
      return { uuid: "ChatMessage.damage" };
    }),
    [first, second] = [s.control(), s.control()];
  const results = await Promise.allSettled([first.run(), second.run()]);
  assert.equal(results[0].status, "fulfilled");
  assert.ok(results[1].reason instanceof Refusal);
  assert.equal(s.rolls.length, 1);
  assert.equal(s.notes.length, 1);
});

test("a card another client used while the damage dialog was open is not used again", async () => {
  const s = scene(async options => {
    await s.message.update({ "flags.spycraft2.handOfGod": "Actor.monk" });
    await options.validateAttackContext();
    return { uuid: "ChatMessage.damage" };
  });
  await assert.rejects(s.control().run(), Refusal);
  assert.deepEqual(s.notes, []);
});

test("a user who cannot mark the attack card is not offered Hand of God", () => {
  const s = scene(async () => null);
  s.message.isOwner = false;
  assert.equal(s.control(), undefined);
});
