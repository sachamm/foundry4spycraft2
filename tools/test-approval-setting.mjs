import test from "node:test";
import assert from "node:assert/strict";
import { registerGCSettings } from "../module/apps/gc/state.mjs";
test("owner approval changes refresh both native v14 item windows and legacy windows once", () => {
  const registered = new Map(),
    rendered = [];
  const legacy = { item: {}, render: () => rendered.push("legacy") };
  const native = { item: {}, render: () => rendered.push("native") };
  globalThis.ui = { windows: { legacy } };
  globalThis.foundry = {
    applications: {
      instances: new Map([
        ["native", native],
        ["legacy", legacy]
      ])
    }
  };
  globalThis.game = {
    settings: { register: (_scope, name, options) => registered.set(name, options) },
    actors: [],
    scenes: []
  };
  registerGCSettings();
  const setting = registered.get("ownerApprovals");
  assert.equal(setting.default, false);
  assert.equal(setting.scope, "world");
  setting.onChange();
  assert.deepEqual(rendered.sort(), ["legacy", "native"]);
});
