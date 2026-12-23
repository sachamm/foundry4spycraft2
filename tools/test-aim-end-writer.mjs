// The Aim-end hook (module/apps/called-shot.mjs): when the aimed target moves more than 5 ft., one connected client
// clears the Aim, and every client that owns the aimer is told.
import test from "node:test";
import assert from "node:assert/strict";

const hooks = {};
globalThis.Hooks = { on: (name, fn) => (hooks[name] ??= []).push(fn), once() {}, callAll() {} };
globalThis.game = { user: null, users: [], actors: [], settings: { get: () => false } };
await import("../module/apps/called-shot.mjs");
const [targetMoved] = hooks.updateToken;

const gc = { id: "gc", isGM: true, active: true },
  assistant = { id: "assistant", isGM: true, active: true },
  ann = { id: "ann", isGM: false, active: true },
  bob = { id: "bob", isGM: false, active: true };

/**
 * The same target move as each connected client sees it. Returns the clients that cleared the Aim and those shown
 * the notice.
 */
function move(connected, { owners = ["ann"], to = { x: 300 } } = {}) {
  const wrote = [],
    told = [];
  const token = {
    uuid: "Scene.s.Token.target",
    name: "Target",
    actor: { uuid: "Actor.target" },
    parent: { grid: { size: 100, distance: 5 }, tokens: [] },
    x: 0,
    y: 0,
    elevation: 0
  };
  const users = Object.assign([...connected], { activeGM: connected.find(user => user.isGM) ?? null });
  for (const user of connected) {
    const owns = candidate => candidate.isGM || owners.includes(candidate.id);
    const aimer = {
      uuid: "Actor.aimer",
      name: "Aimer",
      isOwner: owns(user),
      hasPlayerOwner: true,
      testUserPermission: candidate => owns(candidate),
      getFlag: () => ({
        targetUuid: "Actor.target",
        targetAt: { uuid: token.uuid, x: 0, y: 0, elevation: 0 }
      }),
      unsetFlag: async () => wrote.push(user.id)
    };
    globalThis.game = { user, users, actors: [aimer], settings: { get: () => false } };
    globalThis.ui = { notifications: { info: () => told.push(user.id) } };
    targetMoved(token, to);
  }
  return { wrote, told };
}

test("the hook is registered once", () => {
  assert.equal(hooks.updateToken.length, 1);
});

test("with a GC connected, the GC alone clears the Aim and the owning player is still told", () => {
  const { wrote, told } = move([gc, ann]);
  assert.deepEqual(wrote, ["gc"]);
  assert.deepEqual(told, ["gc", "ann"]);
});

test("a second GC and a player who does not own the aimer do not write", () => {
  const { wrote, told } = move([assistant, gc, ann, bob]);
  assert.deepEqual(wrote, ["assistant"], "the GC Foundry has chosen to lead");
  assert.deepEqual(told, ["assistant", "gc", "ann"]);
});

test("with no GC connected, one of two owning players clears the Aim", () => {
  const { wrote, told } = move([bob, ann], { owners: ["ann", "bob"] });
  assert.deepEqual(wrote, ["ann"]);
  assert.deepEqual(told, ["bob", "ann"]);
});

test("with no GC connected, a lone owning player clears the Aim", () => {
  assert.deepEqual(move([ann, bob]).wrote, ["ann"]);
});

test("a move of 5 ft. or less leaves the Aim alone and tells nobody", () => {
  assert.deepEqual(move([gc, ann], { to: { x: 100 } }), { wrote: [], told: [] });
});
