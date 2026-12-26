import test from "node:test";
import assert from "node:assert/strict";
import { escapeHTML } from "./lib/fake-foundry.mjs";

/* Foundry stand-ins: enough for a queued flat-footed removal to be delivered on the GC's client. */
const registry = new Map();
const gc = { id: "gc", name: "GC", isGM: true },
  owner = { id: "owner", name: "Owner", isGM: false },
  other = { id: "other", name: "Other", isGM: false };
const users = Object.assign(new Map([gc, owner, other].map(user => [user.id, user])), { activeGM: gc });
globalThis.foundry = {
  utils: {
    escapeHTML,
    randomID: (() => {
      let n = 0;
      return () => `id${++n}`;
    })()
  }
};
globalThis.ui = { notifications: { warn: () => null, info: () => null } };
globalThis.ChatMessage = { getSpeaker: ({ actor }) => ({ alias: actor?.name }), create: async data => data };
globalThis.game = {
  user: gc,
  users,
  time: { worldTime: 0 },
  actors: [],
  combats: [],
  messages: [],
  settings: { get: () => true }
};
globalThis.fromUuidSync = uuid => registry.get(uuid) ?? null;
globalThis.fromUuid = async uuid => registry.get(uuid) ?? null;
globalThis.CONFIG = { statusEffects: [{ id: "flat-footed", name: "flat-footed", img: "" }] };

const { queueFlatFootedEnd, deliverFlatFootedEnd, flushFlatFootedEnds } =
  await import("../module/apps/flat-footed-delivery.mjs");
// Loading the attack workflow registers the relay a player's client asks the GC through.
await import("../module/apps/damage-application.mjs");
const { handleRelay } = await import("../module/apps/gc-relay.mjs");

const set = (object, path, value) => {
  const keys = path.split(".");
  let at = object;
  for (const key of keys.slice(0, -1)) at = at[key] ??= {};
  at[keys.at(-1)] = value;
};
const document = data => {
  const made = {
    ...data,
    async update(patch) {
      for (const [path, value] of Object.entries(patch)) set(this, path, value);
      return this;
    }
  };
  registry.set(made.uuid, made);
  return made;
};
let made = 0;

/**
 * A waiting removal on an attack card: `author` wrote the card, `owner` plays its attacker, and the target is a
 * flat-footed character neither of the two players owns.
 */
async function waitingHit({ author, checkKind = "attack", attackerType = "agent", attackerDocument = "Actor" }) {
  const n = ++made;
  const attacker = document({
    uuid: `${attackerDocument}.attacker${n}`,
    documentName: attackerDocument,
    name: `Attacker ${n}`,
    type: attackerType,
    // A document other than an actor is owned by whoever wrote it, as a player's own chat card is.
    testUserPermission: user =>
      user.isGM === true ||
      (attackerDocument === "Actor" ? attackerType === "agent" && user.id === owner.id : user.id === author?.id)
  });
  const target = document({
    uuid: `Actor.target${n}`,
    name: `Target ${n}`,
    type: "npc",
    system: {},
    flags: {},
    statuses: new Set(["flat-footed"]),
    effects: [{ id: "source", statuses: new Set(["flat-footed"]), active: true, toObject: () => ({ _id: "source" }) }],
    removals: 0,
    async deleteEmbeddedDocuments() {
      this.removals++;
      this.effects = [];
      this.statuses.delete("flat-footed");
    }
  });
  const message = document({
    id: `hit${n}`,
    uuid: `ChatMessage.hit${n}`,
    author,
    flags: {
      spycraft2: { actorUuid: attacker.uuid, checkKind, attackResolution: { hit: true, targetUuid: target.uuid } }
    },
    rolls: []
  });
  assert.equal(await queueFlatFootedEnd(message, target), true);
  game.messages = [message];
  return { attacker, target, message, state: () => message.flags.spycraft2.flatFootedEnd.state };
}

test("the GC's client ends flat-footedness for an attack card whose author plays its attacker, or is a GC", async () => {
  for (const [author, attackerType] of [
    [owner, "agent"],
    [gc, "agent"],
    [gc, "npc"]
  ]) {
    const hit = await waitingHit({ author, attackerType });
    assert.equal(await deliverFlatFootedEnd(hit.message), true, `${author.id} / ${attackerType}`);
    assert.equal(hit.target.removals, 1);
    assert.equal(hit.target.statuses.has("flat-footed"), false);
    assert.equal(hit.state(), "complete");
  }
});

test("a card whose author does not play its attacker waits for the GC and leaves the condition", async () => {
  for (const [label, options] of [
    ["another player's character", { author: other }],
    ["an NPC attacker", { author: owner, attackerType: "npc" }],
    ["no author left", { author: null }],
    ["not an attack card", { author: owner, checkKind: "skill" }],
    ["an attacker that is not an actor", { author: other, attackerDocument: "ChatMessage" }]
  ]) {
    // The lead GC's sweep of waiting cards holds to the same rule as a direct delivery.
    for (const deliver of [hit => deliverFlatFootedEnd(hit.message), () => flushFlatFootedEnds()]) {
      const hit = await waitingHit(options);
      await deliver(hit);
      assert.equal(hit.target.removals, 0, label);
      assert.equal(hit.target.statuses.has("flat-footed"), true, label);
      assert.equal(hit.state(), "review", label);
      assert.match(
        hit.message.flags.spycraft2.flatFootedEnd.reason,
        /not an attack posted by its attacker's own player/,
        label
      );
      // A card already set for review is not tried again.
      await flushFlatFootedEnds();
      assert.equal(hit.target.removals, 0, label);
      assert.equal(hit.state(), "review", label);
    }
  }
});

test("the relay answers only the card's author or its attacker's player", async () => {
  const ask = (hit, user) =>
    handleRelay({ action: "endFlatFooted", data: { messageUuid: hit.message.uuid }, userId: user.id }, { user });

  const refused = await waitingHit({ author: owner });
  const answer = await ask(refused, other);
  assert.match(answer.error, /attacker's own player/);
  assert.equal(refused.target.removals, 0);
  assert.equal(refused.state(), "waiting", "a stranger's request does not change the owner's waiting card");

  const allowed = await waitingHit({ author: owner });
  assert.deepEqual(await ask(allowed, owner), { value: true });
  assert.equal(allowed.target.removals, 1);
  assert.equal(allowed.state(), "complete");

  // A GC-written card about the player's character: the player may ask for it.
  const gcCard = await waitingHit({ author: gc });
  assert.deepEqual(await ask(gcCard, owner), { value: true });
  assert.equal(gcCard.target.removals, 1);

  // The author asking does not vouch for a card about a character that author does not play.
  const foreign = await waitingHit({ author: other });
  assert.deepEqual(await ask(foreign, other), { value: false });
  assert.equal(foreign.target.removals, 0);
  assert.equal(foreign.state(), "review");
});
