import test from "node:test";
import assert from "node:assert/strict";

const { pickPoint, cancelPick, PICK_CANCELLED, PICK_ESCAPED } = await import("../module/apps/gc/pick-square.mjs");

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

test("Add NPC waits for the GC to click the spot, previews on pointermove, and cleans up on commit", async () => {
  const { root, board, seen, send } = page();
  const hovered = [];
  let ended = 0;
  const answer = pickPoint({
    board,
    root,
    toCanvas,
    onMove: point => hovered.push(point),
    onEnd: () => (ended += 1)
  });
  // A right-drag to move the view and a click elsewhere on the page pass through.
  send("pointerdown", { button: 2, clientX: 1, clientY: 1 });
  send("pointerdown", { target: {}, clientX: 1, clientY: 1 });
  send("keydown", { key: "a" });
  send("pointermove", { clientX: 5, clientY: 6 });
  send("pointermove", { target: {}, clientX: 9, clientY: 9 });
  send("pointerdown", { clientX: 10, clientY: 20 });
  assert.deepEqual(await answer, { x: 20, y: 40 });
  assert.deepEqual(hovered, [{ x: 10, y: 12 }]);
  assert.equal(ended, 1);
  assert.deepEqual(seen, ["pointerdown", "pointerdown", "keydown", "pointermove", "pointermove"]);
  // Once placed, nothing is listened for any more.
  assert.equal(
    (root.listeners.pointerdown?.length ?? 0) +
      (root.listeners.pointermove?.length ?? 0) +
      (root.listeners.keydown?.length ?? 0),
    0
  );
});

test("Escape cancels placement cleanly with PICK_ESCAPED and cleans up preview", async () => {
  const { root, board, seen, send } = page();
  let ended = 0;
  const answer = pickPoint({ board, root, toCanvas, onEnd: () => (ended += 1) });
  // Escape in a text field belongs to that field and does not cancel placement.
  send("keydown", { key: "Escape", target: { closest: selector => (selector.includes("input") ? {} : null) } });
  send("keydown", { key: "Escape", target: { isContentEditable: true } });
  assert.deepEqual(seen, ["keydown", "keydown"]);
  assert.equal(ended, 0);
  seen.length = 0;
  send("keydown", { key: "Escape" });
  assert.equal(await answer, PICK_ESCAPED);
  assert.equal(ended, 1);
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
test("ghost caches each square until a scene edit and crosses out incomplete and empty groups", async t => {
  const { pickScenePoint } = await import("../module/apps/gc/pick-square.mjs");
  const { root, board, send } = page();
  const classes = {};
  root.documentElement = { classList: { toggle: (name, active) => (classes[name] = active) } };
  const hooks = new Map();
  const listen = (name, fn) => hooks.set(name, fn);
  let lines = 0,
    calculations = 0;
  class Graphics {
    clear() {
      lines = 0;
    }
    lineStyle() {}
    beginFill() {}
    endFill() {}
    drawRect() {}
    moveTo() {}
    lineTo() {
      lines++;
    }
  }
  const globals = {
    document: root,
    PIXI: { Graphics },
    canvas: { ready: true, app: { canvas: board }, controls: { addChild() {} }, canvasCoordinatesFromClient: p => p },
    ui: { notifications: { info() {} } },
    Hooks: { on: listen, once: listen, off: name => hooks.delete(name) }
  };
  for (const [key, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (old) Object.defineProperty(globalThis, key, old);
      else delete globalThis[key];
    });
    globalThis[key] = value;
  }
  const answer = pickScenePoint("Pick", {
    snap: ({ x }) => ({ x: Math.floor(x / 100) * 100, y: 0 }),
    preview: (_, origin) => {
      calculations++;
      return {
        origin,
        corners: calculations === 1 ? [] : [origin],
        available: calculations === 1 ? 0 : 1,
        complete: calculations >= 3
      };
    }
  });
  for (let x = 0; x < 10; x++) send("pointermove", { clientX: x, clientY: 0 });
  assert.equal(calculations, 1);
  assert.equal(lines, 2);
  hooks.get("updateToken")();
  assert.equal(calculations, 2);
  assert.equal(lines, 2);
  hooks.get("deleteWall")();
  assert.equal(lines, 0);
  send("pointermove", { clientX: 101, clientY: 0 });
  assert.equal(calculations, 4);
  assert.equal(classes["sc2-map-picking"], true);
  hooks.get("canvasTearDown")();
  assert.equal(await answer, PICK_CANCELLED);
  assert.equal(classes["sc2-map-picking"], false);
  assert.equal(hooks.size, 0);
});

test("a replaced GC pick cannot restore the HUD under its successor, even when conversion fails", async t => {
  const { pickScenePoint } = await import("../module/apps/gc/pick-square.mjs");
  const { root, board, send } = page();
  const previous = {
    document: globalThis.document,
    canvas: globalThis.canvas,
    Hooks: globalThis.Hooks,
    ui: globalThis.ui
  };
  t.after(() => Object.assign(globalThis, previous));
  const changes = [];
  root.documentElement = { classList: { toggle: (_, active) => changes.push(active) } };
  globalThis.document = root;
  globalThis.Hooks = { once() {}, off() {} };
  globalThis.ui = { notifications: { info() {} } };
  globalThis.canvas = {
    ready: true,
    app: { canvas: board },
    canvasCoordinatesFromClient() {
      throw new Error("conversion failed");
    }
  };
  const first = pickScenePoint("First");
  const second = pickScenePoint("Second");
  assert.equal(await first, PICK_CANCELLED);
  assert.ok(changes.length && changes.every(Boolean));
  send("pointerdown", { clientX: 1, clientY: 2 });
  await assert.rejects(second, /conversion failed/);
  assert.equal(changes.at(-1), false);
  assert.equal(root.listeners.pointerdown.length, 0);
});
