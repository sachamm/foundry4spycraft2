import test from "node:test";
import assert from "node:assert/strict";
import { keepOnScreen } from "../module/apps/dialog-space.mjs";

test("a dialog stays on screen when notifications move down or disappear", () => {
  const notices = [
    { getBoundingClientRect: () => ({ left: 0, right: 200, width: 200, height: 40, top: 300, bottom: 340 }) }
  ];
  const app = {
    dataset: {},
    style: { top: "180px", maxHeight: "" },
    getBoundingClientRect() {
      const top = parseFloat(this.style.top);
      const height = Math.min(550, parseFloat(this.style.maxHeight) || Infinity);
      return { left: 0, right: 200, top, bottom: top + height, height };
    }
  };
  const form = {
    closest: () => app,
    ownerDocument: { querySelectorAll: () => notices, defaultView: { innerHeight: 600, getComputedStyle: () => ({}) } }
  };
  keepOnScreen(form);
  assert.equal(app.style.maxHeight, "284px");
  app.style.top = "100px";
  notices[0].getBoundingClientRect = () => ({ left: 0, right: 200, width: 200, height: 40, top: 450, bottom: 490 });
  keepOnScreen(form);
  assert.equal(app.getBoundingClientRect().bottom, 442);
  app.style.top = "100px";
  notices.length = 0;
  keepOnScreen(form);
  assert.equal(app.getBoundingClientRect().bottom, 592);
});
