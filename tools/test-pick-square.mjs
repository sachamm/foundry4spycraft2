import test from "node:test";
import assert from "node:assert/strict";

const { pickPoint, cancelPick, PICK_CANCELLED } = await import("../module/apps/gc/pick-square.mjs");

/** A document stand-in: capture listeners on the root run first and can stop the board's own handler. */
function page() {
  const root = {},
    board = { id: "board" },
    seen = [];
  const send = (type, init) => {
    let stopped = false;
    const event = {
      type,
      target: board,
      button: 0,
      ...init,
      preventDefault() {},
      stopPropagation() {
        stopped = true;
      }
    };
    for (const listener of root.listeners?.[type] ?? []) listener(event);
    if (!stopped) seen.push(type);
  };
  root.listeners = {};
  root.addEventListener = (type, fn) => (root.listeners[type] = [...(root.listeners[type] ?? []), fn]);
  root.removeEventListener = (type, fn) => (root.listeners[type] = (root.listeners[type] ?? []).filter(f => f !== fn));
  return { root, board, seen, send };
}
const toCanvas = ({ x, y }) => ({ x: x * 2, y: y * 2 });

test("Add NPC waits for the GC to click the spot, and the map does not also take that click (XG1-05)", async () => {
  const { root, board, seen, send } = page();
  const answer = pickPoint({ board, root, toCanvas });
  // A right-drag to move the view and a click elsewhere on the page pass through.
  send("pointerdown", { button: 2, clientX: 1, clientY: 1 });
  send("pointerdown", { target: {}, clientX: 1, clientY: 1 });
  send("keydown", { key: "a" });
  send("pointerdown", { clientX: 10, clientY: 20 });
  assert.deepEqual(await answer, { x: 20, y: 40 });
  assert.deepEqual(seen, ["pointerdown", "pointerdown", "keydown"]);
  // Once placed, nothing is listened for any more.
  assert.equal(root.listeners.pointerdown.length + root.listeners.keydown.length, 0);
});

test("Escape keeps the old placement around the centre of the view", async () => {
  const { root, board, seen, send } = page();
  const answer = pickPoint({ board, root, toCanvas });
  // Escape in a text field belongs to that field and does not place the NPC.
  send("keydown", { key: "Escape", target: { closest: selector => (selector.includes("input") ? {} : null) } });
  send("keydown", { key: "Escape", target: { isContentEditable: true } });
  assert.deepEqual(seen, ["keydown", "keydown"]);
  seen.length = 0;
  send("keydown", { key: "Escape" });
  assert.equal(await answer, null);
  assert.deepEqual(seen, []);
  assert.equal(root.listeners.pointerdown.length + root.listeners.keydown.length, 0);
});

test("a second placement replaces a pick still waiting, so one click never places two NPCs", async () => {
  const { root, board, send } = page();
  const first = pickPoint({ board, root, toCanvas });
  const second = pickPoint({ board, root, toCanvas });
  assert.equal(await first, PICK_CANCELLED);
  assert.equal(root.listeners.pointerdown.length, 1);
  send("pointerdown", { clientX: 1, clientY: 2 });
  assert.deepEqual(await second, { x: 2, y: 4 });
  // A scene change ends a waiting pick the same way.
  const third = pickPoint({ board, root, toCanvas });
  cancelPick();
  assert.equal(await third, PICK_CANCELLED);
  assert.equal(root.listeners.pointerdown.length + root.listeners.keydown.length, 0);
});
