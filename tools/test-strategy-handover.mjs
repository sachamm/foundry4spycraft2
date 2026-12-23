// A Strategy chosen after the GC who asked stopped waiting is sent to the GC who leads now, never dropped (#616).
import test from "node:test";
import assert from "node:assert/strict";

const hooks = new Map();
globalThis.Hooks = {
  on(name, fn) {
    hooks.set(name, [...(hooks.get(name) ?? []), fn]);
    return fn;
  },
  off: (name, fn) =>
    void hooks.set(
      name,
      (hooks.get(name) ?? []).filter(entry => entry !== fn)
    ),
  callAll: (name, ...args) => void (hooks.get(name) ?? []).forEach(fn => fn(...args))
};
const notices = [];
globalThis.ui = {
  notifications: { info: text => notices.push(["info", text]), warn: text => notices.push(["warn", text]) }
};
// The prompt: each test settles it when the player "locks in".
let lockIn = null;
globalThis.foundry = {
  applications: { api: { DialogV2: { input: () => new Promise(resolve => (lockIn = resolve)) } } }
};

const { answerStrategyQuery, setLateStrategySender, strategyPromptOpen } =
  await import("../module/apps/conflict-choice.mjs");

const gc = { id: "gc2", isGM: true };
globalThis.game = { users: { activeGM: { id: "gc1" } } };
const ask = (extra = {}) =>
  answerStrategyQuery(
    {
      title: "Choose",
      choices: [{ id: "redline", available: true }],
      conflictId: "c1",
      side: "prey",
      round: 2,
      ...extra
    },
    { user: gc }
  );
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
const sent = [];
setLateStrategySender(async choice => void sent.push(choice));

test("a choice made while the GC still waits is the query's answer, as before", async () => {
  sent.length = notices.length = 0;
  const answer = ask();
  await tick();
  assert.equal(strategyPromptOpen("c1", "prey"), true);
  lockIn({ strategy: "redline", confirmOther: false });
  assert.deepEqual(await answer, { strategy: "redline", confirmOther: false });
  assert.deepEqual(sent, []);
  assert.deepEqual(notices, []);
  assert.equal(strategyPromptOpen("c1", "prey"), false);
  assert.deepEqual(hooks.get("userConnected"), [], "the prompt stops watching for the GC once it is closed");
});

test("once the GC who asked has left, the choice goes to the GC who leads now and the player is told", async () => {
  sent.length = notices.length = 0;
  const answer = ask();
  await tick();
  // Another user leaving, or the GC joining again, changes nothing; the GC leaving does, even if they come back.
  Hooks.callAll("userConnected", { id: "other" }, false);
  Hooks.callAll("userConnected", gc, false);
  Hooks.callAll("userConnected", gc, true);
  lockIn({ strategy: "redline", confirmOther: true });
  assert.equal(await answer, null, "the query itself answers nothing: its asker is gone");
  assert.deepEqual(sent, [{ id: "c1", side: "prey", round: 2, strategy: "redline", confirmOther: true }]);
  assert.equal(notices.length, 1);
  assert.equal(notices[0][0], "info");
  assert.match(notices[0][1], /went to the GC who leads now\. It is locked in\./);
});

test("a choice the GC who leads now cannot lock in says why, and how to choose again", async () => {
  sent.length = notices.length = 0;
  setLateStrategySender(async () => {
    throw new Error("This round's Strategies are already chosen.");
  });
  const answer = ask();
  await tick();
  Hooks.callAll("userConnected", gc, false);
  lockIn({ strategy: "redline", confirmOther: false });
  assert.equal(await answer, null);
  assert.equal(notices[0][0], "warn");
  assert.match(
    notices[0][1],
    /^Your Strategy was not locked in: This round's Strategies are already chosen\. Ask for the prompt again/
  );
  setLateStrategySender(async choice => void sent.push(choice));
});

test("a choice made after the GC's wait ran out is sent on the same way", async () => {
  sent.length = notices.length = 0;
  const answer = ask({ waitMs: 1 });
  await new Promise(resolve => setTimeout(resolve, 10));
  lockIn({ strategy: "redline", confirmOther: false });
  assert.equal(await answer, null);
  assert.equal(sent.length, 1);
  // A prompt closed with nothing chosen sends nothing, whoever has left.
  const closed = ask();
  await tick();
  Hooks.callAll("userConnected", gc, false);
  lockIn("cancel");
  assert.equal(await closed, null);
  assert.equal(sent.length, 1);
});

test("with no GC connected the player is told the choice was not locked in", async () => {
  sent.length = notices.length = 0;
  const answer = ask();
  await tick();
  Hooks.callAll("userConnected", gc, false);
  game.users.activeGM = null;
  lockIn({ strategy: "redline", confirmOther: false });
  assert.equal(await answer, null);
  assert.deepEqual(sent, []);
  assert.equal(notices[0][0], "warn");
  assert.match(notices[0][1], /no GC is connected\. Ask for the prompt again from the Play tab when a GC is here\./);
  game.users.activeGM = { id: "gc1" };
});
