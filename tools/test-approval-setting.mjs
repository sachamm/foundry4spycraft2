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
  assert.equal(setting.default, true);
  assert.equal(setting.scope, "world");
  setting.onChange();
  assert.deepEqual(rendered.sort(), ["legacy", "native"]);
});

test("the former missionsNext switch stays registered, hidden and on, for Glass Wake macros imported before #491", () => {
  const registered = new Map();
  globalThis.game = {
    settings: {
      register: (_scope, name, options) => registered.set(name, options),
      // As Foundry does, reading a setting nobody registered throws.
      get: (_scope, name) => {
        if (!registered.has(name)) throw new Error(`${name} is not registered`);
        return registered.get(name).default;
      }
    },
    actors: [],
    scenes: []
  };
  registerGCSettings();
  const setting = registered.get("missionsNext");
  assert.deepEqual([setting.scope, setting.config, setting.default], ["world", false, true]);
  // The test an imported macro's serialized command makes before it opens Prep instead of the old setup.
  let next;
  try {
    next = game.settings.get("spycraft2", "missionsNext") === true;
  } catch {
    next = false;
  }
  assert.equal(next, true);
});
