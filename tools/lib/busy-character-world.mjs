/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * A stand-in world (`fake-foundry.mjs`) that runs the system's own resource locks, arbitrated by this GC's client as
 * in a world set to GC-arbitrated locks. A test can then hold a character the way another client's transaction does,
 * and see what the code under test does about it.
 *
 *   const table = await installLockedWorld({ settings: { sceneState: {} } });
 *   const free = table.hold(table.actors[0]);   // another client is inside a transaction on that character
 *   ...
 *   free();
 *   table.restore();
 */
import { installFoundry } from "./fake-foundry.mjs";

const HELD_BY = "gm:another-client";

export async function installLockedWorld({ settings = {}, agents = ["Kestrel", "Gannet"], dialog } = {}) {
  const world = installFoundry({
    user: { isGM: true, id: "ana" },
    settings: {
      lockMode: "gm",
      usagePeriods: { mission: "m1", session: "s1", scene: "sc1", sceneSequence: 4 },
      usagePeriodReview: {},
      gcActionDice: {},
      ...settings
    },
    ...(dialog ? { dialog } : {})
  });
  const { nativeResourceLocks, RESOURCE_LOCK_ID, GC_RESOURCE_LOCK_ID } =
    await import("../../module/services/transactions.mjs");
  const { lockTable } = await import("../../module/rules/gm-locks.mjs");
  const byId = new Map();
  class Actor {
    // The lock service reads a character fresh from the server before it works on it.
    static database = { get: async (cls, { query }) => [byId.get(query._id)].filter(Boolean) };
    constructor(name, index) {
      Object.assign(this, {
        id: name.toLowerCase(),
        uuid: `Actor.${name.toLowerCase()}`,
        name,
        type: "agent",
        isOwner: true,
        isToken: false,
        hasPlayerOwner: false,
        items: new Map(),
        flags: {},
        system: { level: 1, actionDice: { value: 2, max: 3, die: 4 } },
        _stats: { createdTime: index }
      });
    }
    toObject() {
      return {};
    }
    updateSource() {}
    async update(change) {
      for (const [path, value] of Object.entries(change)) {
        const keys = path.split(".");
        let target = this;
        for (const key of keys.slice(0, -1)) target = target[key] ??= {};
        const key = keys.at(-1);
        if (key.startsWith("-=")) delete target[key.slice(2)];
        else target[key.replace(/^==/, "")] = structuredClone(value);
      }
      return this;
    }
  }
  const actors = agents.map((name, index) => new Actor(name, index));
  for (const actor of actors) byId.set(actor.id, actor);
  game.actors = Object.assign(actors, { get: id => byId.get(id) });
  game.scenes = Object.assign([], { get: () => null });
  game.spycraft2 = { resourceLocks: nativeResourceLocks };

  const hold = (actor, scope) => {
    const key = `${actor.uuid}:${scope}`;
    lockTable.acquire([key], HELD_BY, "player2");
    return () => void lockTable.release([key], HELD_BY);
  };
  return {
    world,
    actors,
    /** Another client is inside a resource transaction on this character. Returns the function that ends it. */
    hold: actor => hold(actor, RESOURCE_LOCK_ID),
    /** Another GC's client is changing the GC's action dice (their lock sits on the oldest character). */
    holdGCDice: () => hold(actors[0], GC_RESOURCE_LOCK_ID),
    warnings: () => world.notices.filter(notice => notice.level === "warn").map(notice => notice.message),
    restore() {
      lockTable.reset();
      world.restore();
    }
  };
}
