import test from "node:test";
import assert from "node:assert/strict";
import { installFoundry } from "./lib/fake-foundry.mjs";
import { limitedUseAbilities } from "../module/rules/limited-uses.mjs";
import { SPYCRAFT as cfg } from "../module/config.mjs";

// Settling a Taunt from its card, on the real actor document: its per-scene use counter decides Venomous Dialogue.
const SCENE = "scene-1";
let created = 0;
globalThis.Actor = class {
  constructor(name, feats = []) {
    this.id = `a${++created}`;
    this.uuid = `Actor.${this.id}`;
    this.name = name;
    this.type = "agent";
    this.isOwner = true;
    const system = { activeFeatNames: feats, activeFeatSelections: [] };
    this.system = {
      ...system,
      resourceUses: {},
      actionDice: { value: 0 },
      limitedUses: limitedUseAbilities(system, [], cfg)
    };
  }
  async update(data) {
    for (const [path, value] of Object.entries(data)) {
      const keys = path.replace(/^system\./, "").split(".");
      let target = this.system;
      for (const key of keys.slice(0, -1)) target = target[key] ??= {};
      const key = keys.at(-1);
      if (key.startsWith("-=")) delete target[key.slice(2)];
      else target[key] = value;
    }
  }
};
globalThis.CONFIG = { SPYCRAFT: cfg };
const { SpycraftActor } = await import("../module/documents/actor.mjs");
const { settleTaunt } = await import("../module/apps/taunt.mjs");

/** A resolved Taunt card between a taunter and an opponent, with the dialog answered by `answer`. */
function table({ feats = ["Venomous Dialogue"], answer }) {
  const taunter = new SpycraftActor("Ash", feats),
    opponent = new SpycraftActor("Vex"),
    events = [];
  const world = installFoundry({
    user: { isGM: true },
    settings: { usagePeriods: { scene: SCENE }, usagePeriodReview: null },
    dialog: (kind, options) => answer({ taunter, opponent, options })
  });
  const create = ChatMessage.create;
  ChatMessage.create = async data => {
    events.push("posted");
    return create(data);
  };
  globalThis.fromUuidSync = uuid => [taunter, opponent].find(actor => actor.uuid === uuid) ?? null;
  const message = {
    id: "taunt",
    uuid: "ChatMessage.taunt",
    flags: {
      spycraft2: {
        actorUuid: taunter.uuid,
        resolved: true,
        effectiveTotal: 18,
        taunt: {
          role: "attacker",
          opponentUuid: opponent.uuid,
          combat: { id: "c", started: true, round: 2, turn: 1 }
        }
      }
    },
    async update(data) {
      events.push("settled");
      this.flags.spycraft2.tauntOutcome = data["flags.spycraft2.tauntOutcome"];
    }
  };
  return { world, taunter, opponent, message, events };
}
const spend = actor => (actor.system.resourceUses.venomousDialogue = { epoch: SCENE, used: 1 });
const lines = world => world.messages.map(m => m.content);
const venomousBox = world => world.dialogs[0].options.content.match(/<input name="venomous"[^>]*>/)?.[0] ?? null;
const offersVenomous = world => /^<input name="venomous" type="checkbox" \/>$/.test(venomousBox(world) ?? "");

test("a won Taunt with the scene's Venomous Dialogue use unspent offers the feat and spends the use", async () => {
  const { world, taunter, message, events } = table({ answer: () => ({ declared: "won", venomous: true }) });
  try {
    const outcome = await settleTaunt(message);
    assert.equal(outcome.attackerWon, true);
    assert.equal(offersVenomous(world), true);
    assert.equal(lines(world).length, 1);
    assert.match(lines(world)[0], /^Venomous Dialogue:/);
    assert.equal(taunter.system.resourceUses.venomousDialogue.used, 1);
    assert.equal(message.flags.spycraft2.tauntOutcome.attackerWon, true);
    assert.deepEqual(events, ["posted", "settled"], "the card is settled once its result is posted");
  } finally {
    world.restore();
  }
});

test("with the scene's use spent the dialog shows Venomous Dialogue disabled with the reason, and the standard result is posted", async () => {
  const setup = table({ answer: () => ({ declared: "won", venomous: true }) });
  const { world, taunter, message } = setup;
  spend(taunter);
  try {
    await settleTaunt(message);
    assert.equal(offersVenomous(world), false);
    assert.match(venomousBox(world), / disabled /);
    assert.match(world.dialogs[0].options.content, /used this scene; it is available again next scene/);
    assert.equal(lines(world).length, 1);
    assert.match(lines(world)[0], /^Taunt succeeds:/);
    assert.equal(taunter.system.resourceUses.venomousDialogue.used, 1);
    assert.equal(message.flags.spycraft2.tauntOutcome.attackerWon, true);
  } finally {
    world.restore();
  }
});

test("a use spent while the dialog is open is refused and the standard result is posted instead", async () => {
  const { world, taunter, message, events } = table({
    answer: ({ taunter }) => {
      spend(taunter);
      return { declared: "wonCritical", venomous: true };
    }
  });
  globalThis.Roll = class {
    total = 5;
    async evaluate() {
      return this;
    }
    async toMessage(data) {
      return ChatMessage.create({ content: data.flavor });
    }
  };
  try {
    const outcome = await settleTaunt(message);
    assert.equal(outcome.critical, true);
    assert.equal(offersVenomous(world), true, "the use was still there when the dialog opened");
    assert.match(world.notices.map(n => n.message).join("\n"), /no uses remain this scene/);
    assert.deepEqual(
      lines(world).map(line => line.split(":")[0]),
      ["Taunt succeeds", "Critical Taunt"]
    );
    assert.equal(taunter.system.resourceUses.venomousDialogue.used, 1);
    assert.deepEqual(events, ["posted", "posted", "settled"]);
  } finally {
    delete globalThis.Roll;
    world.restore();
  }
});

test("a taunter without the feat is not offered it", async () => {
  const { world, message } = table({ feats: [], answer: () => ({ declared: "won" }) });
  try {
    await settleTaunt(message);
    assert.equal(venomousBox(world), null, "a taunter without the feat sees no Venomous Dialogue box");
    assert.match(lines(world)[0], /^Taunt succeeds:/);
  } finally {
    world.restore();
  }
});

test("a lost Taunt gives the opponent the attack bonus, then settles the card", async () => {
  const { world, opponent, taunter, message, events } = table({ answer: () => ({ declared: "lostCritical" }) });
  try {
    await settleTaunt(message);
    assert.deepEqual(
      opponent.system.tauntBonuses.map(row => [row.targetUuid, row.bonus, row.sourceMessage]),
      [[taunter.uuid, 2, "ChatMessage.taunt"]]
    );
    assert.match(lines(world)[0], /^Taunt fails:/);
    assert.deepEqual(events, ["posted", "settled"]);
  } finally {
    world.restore();
  }
});

test("a result that cannot be posted leaves the card open to settle again", async () => {
  const { world, message } = table({ answer: () => ({ declared: "won" }) });
  ChatMessage.create = async () => {
    throw new Error("post failed");
  };
  try {
    await assert.rejects(settleTaunt(message), /post failed/);
    assert.equal(message.flags.spycraft2.tauntOutcome, undefined);
  } finally {
    world.restore();
  }
});

test("a closed dialog settles nothing", async () => {
  const { world, message } = table({ answer: () => null });
  try {
    assert.equal(await settleTaunt(message), null);
    assert.deepEqual([lines(world), message.flags.spycraft2.tauntOutcome], [[], undefined]);
  } finally {
    world.restore();
  }
});
