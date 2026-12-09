import test from "node:test";
import assert from "node:assert/strict";
import {
  systemErrorNotice,
  registerErrorNotices,
  isRefusal,
  withoutExpectedServerError,
  refuseOrThrow,
  refuseStepOrThrow,
  Refusal
} from "../module/error-notices.mjs";

const fromSystem = message => {
  const error = new Error(message);
  error.stack = `Error: ${message}\n    at plan (http://localhost:30000/systems/spycraft2/module/rules/x.mjs:1:1)`;
  return error;
};

test("only this system's own errors are shown", () => {
  assert.equal(systemErrorNotice(fromSystem("Roll the save first.")), "Roll the save first.");
  const other = new Error("core");
  other.stack = "Error: core\n    at x (http://localhost:30000/scripts/foundry.mjs:1:1)";
  assert.equal(systemErrorNotice(other), null);
  assert.equal(systemErrorNotice("text"), null);
  assert.equal(systemErrorNotice(undefined), null);
});

test("an unhandled refusal becomes an on-screen warning; a fault stays an error", () => {
  let listener;
  const warned = [],
    errors = [];
  globalThis.ui = { notifications: { warn: message => warned.push(message), error: message => errors.push(message) } };
  const originalError = console.error,
    originalDebug = console.debug;
  console.error = () => {};
  console.debug = () => {};
  try {
    registerErrorNotices({ addEventListener: (type, fn) => type === "unhandledrejection" && (listener = fn) });
    let prevented = false;
    listener({ reason: fromSystem("The ledger changed."), preventDefault: () => (prevented = true) });
    assert.deepEqual(warned, ["The ledger changed."]);
    assert.equal(prevented, true);
    const fault = new TypeError("x is undefined");
    fault.stack = `TypeError: x is undefined\n    at plan (http://localhost:30000/systems/spycraft2/module/rules/x.mjs:1:1)`;
    listener({ reason: fault, preventDefault() {} });
    assert.deepEqual(errors, ["x is undefined"]);
    assert.equal(isRefusal(new Error("no")), true);
    assert.equal(isRefusal(new RangeError("no")), false);
  } finally {
    console.error = originalError;
    console.debug = originalDebug;
    delete globalThis.ui;
  }
});

test("only the expected SocketError for an active lock attempt goes to debug; unrelated and later failures stay errors", async () => {
  class SocketError extends Error {}
  const previous = { ui: globalThis.ui, foundry: globalThis.foundry, error: console.error, debug: console.debug };
  const errors = [],
    debug = [],
    toasts = [];
  const expected = new SocketError("The _id [sc2ResourceLock1] already exists within the parent collection");
  const other = new SocketError("The _id [ordinaryItem] already exists within the parent collection");
  try {
    globalThis.foundry = { helpers: { SocketError } };
    globalThis.ui = { notifications: { error: message => toasts.push(message) } };
    console.error = error => errors.push(error);
    console.debug = error => debug.push(error);
    await assert.rejects(
      withoutExpectedServerError(/_id \[sc2ResourceLock1\] already exists/, async () => {
        console.error(expected);
        ui.notifications.error(expected.message);
        console.error(other);
        ui.notifications.error(other.message);
        console.error(new TypeError(expected.message));
        await Promise.resolve();
        throw expected;
      }),
      error => error === expected
    );
    assert.deepEqual(debug, [expected]);
    assert.equal(errors.length, 2);
    assert.deepEqual(toasts, [other.message]);
    console.error(expected);
    ui.notifications.error(expected.message);
    assert.equal(errors.at(-1), expected);
    assert.equal(toasts.at(-1), expected.message);
  } finally {
    globalThis.ui = previous.ui;
    globalThis.foundry = previous.foundry;
    console.error = previous.error;
    console.debug = previous.debug;
  }
});

test("a catch block shows a refusal but lets a fault through", () => {
  const warned = [];
  globalThis.ui = { notifications: { warn: message => warned.push(message), info: () => null } };
  assert.equal(refuseOrThrow(new Error("Roll the save first.")), false);
  assert.equal(refuseStepOrThrow(new Refusal("The character is busy.")), null);
  assert.deepEqual(warned, ["Roll the save first.", "The character is busy."]);
  const fault = new TypeError("x is undefined");
  assert.throws(() => refuseOrThrow(fault), TypeError);
  assert.throws(() => refuseStepOrThrow(fault), TypeError);
  assert.equal(warned.length, 2, "a fault is not shown as a rule's refusal");
});

test("rule modules throw Refusal for rule refusals", async () => {
  const { actionDieAwardPlan } = await import("../module/rules/action-dice.mjs");
  assert.throws(
    () => actionDieAwardPlan({ actionDice: { current: 1 } }, { count: 0 }),
    error => error instanceof Refusal && isRefusal(error)
  );
});
