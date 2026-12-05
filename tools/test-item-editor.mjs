import test from "node:test";
import assert from "node:assert/strict";
import { openItemEditor } from "../module/apps/item-choices.mjs";

test("an item editor waits for rendering before raising and focusing, including an already open editor", async () => {
  const events = [];
  const sheet = {
    async render(options) {
      events.push(["render", options]);
      await Promise.resolve();
      events.push("rendered");
      return this;
    },
    bringToFront() {
      events.push("front");
    },
    element: {
      querySelector: () => ({
        focus() {
          events.push("focus");
        }
      })
    }
  };
  assert.equal(await openItemEditor({ sheet }), sheet);
  assert.deepEqual(events, [["render", { force: true }], "rendered", "front", "focus"]);
  events.length = 0;
  await openItemEditor({ sheet }, "system.possessionSource");
  assert.deepEqual(events, [["render", { force: true, focusField: "system.possessionSource" }], "rendered", "front"]);
  assert.equal(await openItemEditor(null), null);
});
