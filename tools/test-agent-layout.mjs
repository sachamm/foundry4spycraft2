import test from "node:test";
import assert from "node:assert/strict";
import { updateAgentLayout } from "../module/sheets/agent-layout.mjs";

test("Play opens compact, keeps manual resizing, and restores each view's width", () => {
  const panes = [{ scrollTop: 300, scrollLeft: 20 }],
    element = { ownerDocument: { defaultView: { innerWidth: 1280 } }, querySelectorAll: () => panes },
    sheet = {
      position: { width: 860 },
      setPosition(patch) {
        Object.assign(this.position, patch);
      }
    };
  updateAgentLayout(element, { editMode: false }, sheet);
  assert.equal(sheet.position.width, 640);
  sheet.position.width = 690;
  updateAgentLayout(element, { editMode: false }, sheet);
  assert.equal(sheet.position.width, 690, "a normal redraw never undoes a manual resize");
  assert.equal(panes[0].scrollTop, 300);
  updateAgentLayout(element, { editMode: true }, sheet);
  assert.equal(sheet.position.width, 860);
  sheet.position.width = 900;
  updateAgentLayout(element, { editMode: false }, sheet);
  assert.equal(sheet.position.width, 690);
  assert.deepEqual(panes[0], { scrollTop: 0, scrollLeft: 0 }, "Done opens the top of Play");
  updateAgentLayout(element, { editMode: true }, sheet);
  assert.equal(sheet.position.width, 900);
});

test("a supplied opening width is respected and a small viewport bounds a mode switch", () => {
  const element = { ownerDocument: { defaultView: { innerWidth: 600 } } },
    sheet = {
      position: { width: 550 },
      setPosition(patch) {
        Object.assign(this.position, patch);
      }
    };
  updateAgentLayout(element, { editMode: false }, sheet);
  assert.equal(sheet.position.width, 550);
  updateAgentLayout(element, { editMode: true }, sheet);
  assert.equal(sheet.position.width, 576);
});
