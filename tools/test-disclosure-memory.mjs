import test from "node:test";
import assert from "node:assert/strict";
import { rememberDisclosures } from "../module/apps/disclosure-memory.mjs";

const details = (key, extra = {}) => {
  const listeners = [];
  return {
    dataset: { key, ...extra },
    open: false,
    isConnected: true,
    addEventListener: (type, fn) => listeners.push(fn),
    toggle(open) {
      this.open = open;
      for (const fn of listeners) fn();
    },
    listeners
  };
};
const root = list => ({ querySelectorAll: () => list });

test("a disclosure keeps the state the user left it in, per view", () => {
  const open = {},
    notes = details("notes");
  rememberDisclosures(root([notes]), open, { prefix: "edit:" });
  notes.toggle(true);
  assert.deepEqual(open, { "edit:notes": true });
  const redrawn = details("notes");
  rememberDisclosures(root([redrawn]), open, { prefix: "edit:" });
  assert.equal(redrawn.open, true);
  // The same element kept into another view records under that view, with one listener.
  rememberDisclosures(root([notes]), open, { prefix: "play:" });
  notes.toggle(false);
  assert.equal(notes.listeners.length, 1);
  assert.deepEqual(open, { "edit:notes": true, "play:notes": false });
});

test("a forced section opens once for its reason, then the user's choice holds", () => {
  const open = { charisma: false },
    forced = {};
  const first = details("charisma", { forceOpen: "pick" });
  rememberDisclosures(root([first]), open, { forced });
  assert.equal(first.open, true);
  first.toggle(false);
  const again = details("charisma", { forceOpen: "pick" });
  rememberDisclosures(root([again]), open, { forced });
  assert.equal(again.open, false, "the same reason does not reopen it");
  rememberDisclosures(root([details("charisma")]), open, { forced });
  assert.deepEqual(forced, {}, "a settled reason is forgotten");
});
