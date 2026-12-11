import test from "node:test";
import assert from "node:assert/strict";

const { pickPoint } = await import("../module/apps/gc/pick-square.mjs");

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
  send("keydown", { key: "Escape" });
  assert.equal(await answer, null);
  assert.deepEqual(seen, []);
  assert.equal(root.listeners.pointerdown.length + root.listeners.keydown.length, 0);
});
