import test from "node:test";
import assert from "node:assert/strict";

globalThis.ui = { notifications: { warn: () => ({ native: true }), info: () => ({ native: true }) } };
const { runChatAction } = await import("../module/apps/chat-action-feedback.mjs");
const { refuse, refuseStep, decline, Refusal, isRefusal } = await import("../module/error-notices.mjs");

/** The few DOM members runChatAction touches. */
function card() {
  const doc = { activeElement: null, body: {}, querySelectorAll: () => [] };
  const button = {
    disabled: false,
    isConnected: true,
    ownerDocument: doc,
    nextElementSibling: null,
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    removeAttribute(name) {
      delete this.attributes[name];
    },
    closest: () => null,
    after(node) {
      node.isConnected = true;
      this.status = node;
    }
  };
  doc.createElement = () => ({
    isConnected: false,
    attributes: {},
    setAttribute(name, value) {
      this.attributes[name] = value;
    },
    remove() {
      this.isConnected = false;
    }
  });
  return button;
}

test("concurrent cards retain their own relay outcome and transport failures remain retryable", async () => {
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game };
  const listeners = new Map();
  globalThis.Hooks = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return fn;
    },
    off(event, fn) {
      listeners.get(event)?.delete(fn);
    },
    callAll(event, ...args) {
      for (const fn of listeners.get(event) ?? []) fn(...args);
    }
  };
  const first = card(),
    second = card(),
    messages = new Map();
  for (const [id, button] of [
    ["first", first],
    ["second", second]
  ]) {
    button.dataset = { rollControl: "resolve" };
    button.classList = { remove() {} };
    button.closest = () => ({ dataset: { messageId: id } });
    messages.set(id, {
      isOwner: true,
      flags: { spycraft2: {} },
      async update(patch) {
        this.flags.spycraft2.gcDeclinedSteps =
          patch["flags.spycraft2.gcDeclinedSteps"] ?? this.flags.spycraft2.gcDeclinedSteps;
        this.updates = [...(this.updates ?? []), patch];
      }
    });
  }
  globalThis.game = { messages };
  let finishFirst, finishSecond;
  const gateFirst = new Promise(resolve => (finishFirst = resolve)),
    gateSecond = new Promise(resolve => (finishSecond = resolve));
  try {
    const one = runChatAction(first, async () => {
      Hooks.callAll("spycraft2.relaySent", "resolve", { id: "one", messageId: "first" });
      await gateFirst;
      Hooks.callAll("spycraft2.relayAnswered", "resolve", false, "Connection lost", {
        id: "one",
        messageId: "first",
        state: "failed"
      });
      return false;
    });
    const two = runChatAction(second, async () => {
      Hooks.callAll("spycraft2.relaySent", "resolve", { id: "two", messageId: "second" });
      await gateSecond;
      Hooks.callAll("spycraft2.relayAnswered", "resolve", false, "The GC declined", {
        id: "two",
        messageId: "second",
        state: "declined"
      });
      return false;
    });
    finishSecond();
    await two;
    finishFirst();
    await one;
    assert.match(first.status.textContent, /Connection lost/);
    assert.match(second.status.textContent, /The GC declined/);
    assert.equal(first.dataset.gcDeclined, undefined);
    assert.equal(messages.get("first").updates, undefined);
    assert.equal(second.dataset.gcDeclined, "true");
    assert.equal(first.disabled, false);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("a chat-card action reports finished, refused or cancelled, and nothing else", async () => {
  let button = card();
  await runChatAction(button, async () => ({ done: true }));
  assert.match(button.status.textContent, /^Done\./);
  assert.equal(button.disabled, false);

  button = card();
  await runChatAction(button, async () => undefined);
  assert.match(button.status.textContent, /^Done\./);

  // A refusal names its reason beside the button, whatever the handler went on to return.
  for (const refusal of [() => refuse("Roll the save first."), () => refuseStep("Roll the save first.")]) {
    button = card();
    await runChatAction(button, async () => refusal());
    assert.equal(button.status.textContent, "Not done: Roll the save first.");
  }
  button = card();
  await runChatAction(button, async () => {
    refuseStep("The character is busy.");
    return { swallowed: true };
  });
  assert.equal(button.status.textContent, "Not done: The character is busy.");
  button = card();
  await runChatAction(button, async () => decline("Nothing is awaiting review."));
  assert.equal(button.status.textContent, "Not done: Nothing is awaiting review.");
  button = card();
  await runChatAction(button, async () => false);
  assert.match(button.status.textContent, /^Not done/);

  // A closed dialog leaves no status line.
  button = card();
  await runChatAction(button, async () => null);
  assert.equal(button.status.isConnected, false);

  button = card();
  await runChatAction(button, async () => {
    throw new Refusal("Choose a target first.");
  });
  assert.equal(button.status.textContent, "Not done: Choose a target first.");
  assert.equal(button.status.attributes.role, "alert");

  button = card();
  const error = console.error;
  console.error = () => {};
  await runChatAction(button, async () => null.missing);
  console.error = error;
  assert.match(button.status.textContent, /^Action failed/);
  assert.equal(button.disabled, false, "a thrown Roll damage error cannot leave the original card locked");
  assert.equal(button.attributes["aria-busy"], undefined);
});

test("refusal helpers return the value a limited-use callback needs, and Refusal is told apart from a fault", () => {
  assert.equal(refuse("x"), false);
  assert.equal(refuseStep("x"), null);
  assert.equal(decline("x"), null);
  assert.ok(isRefusal(new Refusal("x")));
  assert.ok(isRefusal(new Error("x")));
  assert.ok(!isRefusal(new TypeError("x")));
});

test("a retry finishes clearing its old decline marker before the new action takes its snapshot", async () => {
  const previous = globalThis.game;
  const button = card();
  button.dataset = { rollControl: "retry-cover" };
  button.closest = () => ({ dataset: { messageId: "retry-source" } });
  const message = {
    isOwner: true,
    flags: { spycraft2: { gcDeclinedSteps: { "retry-cover": "No GC" } } },
    async update() {
      await Promise.resolve();
      delete this.flags.spycraft2.gcDeclinedSteps["retry-cover"];
    }
  };
  globalThis.game = { messages: new Map([["retry-source", message]]) };
  try {
    await runChatAction(button, async () => {
      assert.equal(message.flags.spycraft2.gcDeclinedSteps["retry-cover"], undefined);
      return null;
    });
  } finally {
    globalThis.game = previous;
  }
});

test("a keyboard press that waits on the GC parks the focus on the waiting line, then hands it on", async () => {
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game, setTimeout: globalThis.setTimeout };
  const listeners = new Map();
  globalThis.Hooks = {
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event).add(fn);
      return fn;
    },
    off(event, fn) {
      listeners.get(event)?.delete(fn);
    },
    callAll(event, ...args) {
      for (const fn of listeners.get(event) ?? []) fn(...args);
    }
  };
  globalThis.game = { messages: new Map() };
  // The later looks are not part of this test.
  globalThis.setTimeout = undefined;
  const button = card(),
    doc = button.ownerDocument;
  button.dataset = {};
  button.classList = { remove() {} };
  button.closest = selector => (selector === "[data-message-id]" ? { dataset: { messageId: "m1" } } : null);
  button.focus = () => (doc.activeElement = button);
  doc.activeElement = button;
  let waitingFocus = null;
  try {
    await runChatAction(button, async () => {
      // Spent while it runs: the browser lets go of a disabled button.
      doc.activeElement = doc.body;
      button.status.focus = () => (doc.activeElement = button.status);
      Hooks.callAll("spycraft2.relaySent", "resolve", {});
      waitingFocus = doc.activeElement;
      Hooks.callAll("spycraft2.relayAnswered", "resolve", false, "No", {});
      return false;
    });
    assert.equal(waitingFocus, button.status, "focus waits on the line, not the page");
    assert.equal(button.status.tabIndex, -1);
    // Declined: the button is pressable again and takes the focus back from the line.
    assert.equal(button.disabled, false);
    assert.equal(doc.activeElement, button);
  } finally {
    Object.assign(globalThis, previous);
  }
});

test("an optional GC step whose dialog closed with nothing chosen hands the focus on to Roll damage", async () => {
  const previous = { Hooks: globalThis.Hooks, game: globalThis.game, setTimeout: globalThis.setTimeout };
  const left = [];
  globalThis.Hooks = { on: () => null, off() {}, callAll: (event, button) => left.push([event, button]) };
  globalThis.game = { messages: new Map() };
  globalThis.setTimeout = undefined;
  for (const optional of [true, false]) {
    left.length = 0;
    const button = card(),
      doc = button.ownerDocument;
    const rollDamage = { tagName: "BUTTON", focus: () => (doc.activeElement = rollDamage) };
    const cardNode = {
      dataset: { messageId: "m1" },
      closest: selector => (selector.includes("chat-log") ? {} : null),
      querySelector: selector => (selector.includes('data-roll-key="rollDamage"') ? rollDamage : null)
    };
    doc.querySelectorAll = () => [cardNode];
    button.dataset = { rollControl: "activateThreat", gcStep: "true", ...(optional ? { gcOptional: "true" } : {}) };
    button.closest = selector => (selector === "[data-message-id]" ? cardNode : null);
    button.focus = () => (doc.activeElement = button);
    doc.activeElement = button;
    try {
      // The dialog gave the focus back to the step it was opened from.
      await runChatAction(button, async () => null);
    } catch (error) {
      Object.assign(globalThis, previous);
      throw error;
    }
    if (optional) {
      assert.equal(doc.activeElement, rollDamage, "the next step after a let-be threat is Roll damage");
      assert.deepEqual(left, [["spycraft2.gcStepLeft", button]], "the key passes over the step as well");
    } else {
      assert.equal(doc.activeElement, button, "a required step keeps the focus");
      assert.deepEqual(left, []);
    }
  }
  Object.assign(globalThis, previous);
});
