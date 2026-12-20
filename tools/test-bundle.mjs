import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundle, bundleCss } from "./bundle.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

/**
 * Loads an entry file in a fresh process with stand-ins for Foundry's globals, and prints the hooks it registers
 * while loading, in order.
 */
const PROBE = `
const calls = [];
const registeredSheets = [];
let agentSheetClass = null;
let initCallback = null;
const readyCallbacks = [];
const stand = (name, seed = {}) => {
  const fn = function () {};
  Object.assign(fn, seed);
  return new Proxy(fn, {
    get: (target, key) => {
      if (key === "then") return undefined;
      if (key === "prototype") return target.prototype;
      if (key === Symbol.toPrimitive) return () => name;
      if (key === Symbol.iterator) return function* () {};
      if (key === "registerSheet")
        return (_a, b, c) => {
          const cls = typeof b === "function" ? b : c;
          const sheetName = cls?.name ?? "";
          registeredSheets.push(sheetName);
          if (sheetName === "SpycraftAgentSheet") agentSheetClass = cls;
        };
      if (Object.hasOwn(target, key)) return target[key];
      const child = stand(name + "." + String(key));
      target[key] = child;
      return child;
    },
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
    apply: () => stand(name),
    construct: () => ({})
  });
};
globalThis.Hooks = {
  on: name => calls.push("on:" + name),
  once: (name, fn) => {
    calls.push("once:" + name);
    if (name === "init") initCallback = fn;
    if (name === "ready") readyCallbacks.push(fn);
  },
  callAll: () => {}
};
for (const name of ["foundry", "CONFIG", "CONST", "game", "ui", "Roll", "Actor", "Item", "ChatMessage", "Combat", "Combatant", "ActiveEffect", "document", "window", "Handlebars"])
  globalThis[name] = stand(name);
globalThis.CONFIG.statusEffects = [];
globalThis.CONFIG.specialStatusEffects = {};
globalThis.CONFIG.TextEditor = { enrichers: [] };
globalThis.game.user = { id: "gm1", isGM: process.argv[3] === "gm" || process.argv[3] === "gm-relay" };
globalThis.game.users = { activeGM: { isSelf: false } };
globalThis.game.settings = { register: () => {}, get: (_ns, key) => (key === "mission" ? { antagonists: [] } : {}) };
globalThis.game.actors = [];
globalThis.game.combats = [];
await import(process.argv[2]);
if (initCallback) initCallback();
const mission = globalThis.game.spycraft2?.gc?.mission;
const sampleActor = { uuid: "Actor.npc1", name: "Guard", isToken: false };
const syncMissionApi = {
  placedName: mission?.placedName?.(sampleActor),
  actorKeysUuid: mission?.actorKeys?.(sampleActor)?.uuid,
  antagonistRowFor: mission?.antagonistRowFor?.(sampleActor),
  antagonistRecorded: mission?.antagonistRecorded?.(sampleActor)
};
const classNames = {
  SpycraftActor: globalThis.CONFIG.Actor?.documentClass?.name ?? "",
  SpycraftItem: globalThis.CONFIG.Item?.documentClass?.name ?? "",
  SpycraftBrowser: globalThis.game.spycraft2?.SpycraftBrowser?.name ?? ""
};
let gmChunkLoaded = false;
let missionsConsoleName = "";
let lazyUiLoaded = false;
if (process.argv[3] === "gm") {
  for (const fn of readyCallbacks) await fn();
  missionsConsoleName = globalThis.CONFIG.ui?.gc?.name ?? "";
  gmChunkLoaded = missionsConsoleName === "MissionsConsole";
  // Exercise the bundled lazy-ui chunk through a deferred sheet action.
  const openGlossary = agentSheetClass?.DEFAULT_OPTIONS?.actions?.openGlossary;
  if (typeof openGlossary === "function") {
    await openGlossary();
    lazyUiLoaded = true;
  }
}
let feintRelayError = "";
if (process.argv[3] === "gm-relay") {
  globalThis.game.users = { get: id => (id === "p1" ? { id: "p1", isGM: false } : null), activeGM: { isSelf: true } };
  const query = globalThis.CONFIG.queries["spycraft2.relay"];
  const res = await query({ action: "settleFeint", data: {}, userId: "p1" }, { user: { id: "p1" } });
  feintRelayError = String(res?.error ?? "");
}
console.log(JSON.stringify({ calls, registeredSheets, syncMissionApi, classNames, gmChunkLoaded, missionsConsoleName, lazyUiLoaded, feintRelayError }));
process.exit(0);
`;

function probeEntry(probe, entry, mode = "") {
  const args = mode ? [probe, pathToFileURL(entry).href, mode] : [probe, pathToFileURL(entry).href];
  const run = spawnSync(process.execPath, args, { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1));
}

test("the release bundle is minified, code-split cleanly, and starts up as the modules do", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sc2-bundle-"));
  try {
    const outfile = join(dir, "spycraft2.mjs");
    const result = await bundle({ write: false, outfile });
    const code = result.outputFiles.find(file => file.path === outfile);
    const map = result.outputFiles.find(file => file.path === `${outfile}.map`);
    assert.ok(code && map, "expected the bundle and its source map");
    const jsFiles = result.outputFiles.filter(file => file.path.endsWith(".js") || file.path.endsWith(".mjs"));
    const chunkFiles = jsFiles.filter(file => file.path !== outfile);
    assert.ok(chunkFiles.length >= 1, "expected lazy chunks from dynamic imports");
    for (const file of jsFiles) {
      // Nothing under module/ is left unbundled: only ./chunks/* relative imports are allowed.
      assert.doesNotMatch(file.text, /["']\.{1,2}\/module\//);
    }
    assert.match(code.text, /sourceMappingURL=spycraft2\.mjs\.map/);
    // The code may still fetch data files from module/ at run time; the release workflow must ship chunks and CSS.
    const workflow = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
    assert.match(workflow, /npm run bundle/);
    assert.match(workflow, /find module -type f ! -name '\*\.mjs'/);
    assert.match(workflow, /dist\/chunks/);
    assert.match(workflow, /spycraft2\.bundle\.css/);
    assert.doesNotMatch(workflow, /zip -r[^\n]* module /, "module/ sources are replaced by the bundle");
    const allSources = result.outputFiles
      .filter(file => file.path.endsWith(".map"))
      .flatMap(file => JSON.parse(file.text).sources);
    assert.ok(allSources.some(source => source.endsWith("module/rules/engine.mjs")));
    for (const file of result.outputFiles) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.contents);
    }
    const probe = join(dir, "probe.mjs");
    writeFileSync(probe, PROBE);
    const fromSource = probeEntry(probe, join(ROOT, "spycraft2.mjs"));
    const fromBundle = probeEntry(probe, outfile);
    assert.ok(fromSource.calls.includes("once:init") && fromSource.calls.includes("once:ready"));
    // Exact same set of hooks registered, and entry-point hooks from once:init onward keep identical order.
    assert.deepEqual([...fromBundle.calls].sort(), [...fromSource.calls].sort());
    assert.deepEqual(
      fromBundle.calls.slice(fromBundle.calls.indexOf("once:init")),
      fromSource.calls.slice(fromSource.calls.indexOf("once:init"))
    );
    // Foundry v14 derives sheet IDs and render<ClassName> hooks from constructor names; explicit naming must preserve them.
    for (const sheetName of [
      "SpycraftAgentSheet",
      "SpycraftNpcSheet",
      "SpycraftItemSheet",
      "SpycraftVehicleSheet",
      "MissionSummarySheet"
    ]) {
      assert.ok(
        fromBundle.registeredSheets.includes(sheetName),
        `expected bundled sheet class name ${sheetName}, got ${JSON.stringify(fromBundle.registeredSheets)}`
      );
    }
    assert.deepEqual(fromBundle.classNames, {
      SpycraftActor: "SpycraftActor",
      SpycraftItem: "SpycraftItem",
      SpycraftBrowser: "SpycraftBrowser"
    });
    assert.deepEqual(fromBundle.syncMissionApi, {
      placedName: "Guard",
      actorKeysUuid: "Actor.npc1",
      antagonistRowFor: null,
      antagonistRecorded: false
    });
    // Exercise both bundled lazy chunks (gm-bootstrap on GM ready + lazy-ui on first deferred sheet action).
    const fromBundleGM = probeEntry(probe, outfile, "gm");
    assert.equal(fromBundleGM.missionsConsoleName, "MissionsConsole");
    assert.equal(fromBundleGM.gmChunkLoaded, true);
    assert.equal(fromBundleGM.lazyUiLoaded, true);
    // Verify deferred relays (e.g. settleFeint) auto-load on first incoming player query before lazy-ui is opened.
    const fromSourceRelay = probeEntry(probe, join(ROOT, "spycraft2.mjs"), "gm-relay");
    assert.equal(fromSourceRelay.feintRelayError, "The Feint checks are no longer there.");
    const fromBundleRelay = probeEntry(probe, outfile, "gm-relay");
    assert.equal(fromBundleRelay.feintRelayError, "The Feint checks are no longer there.");
    assert.ok(jsFiles.length <= 12, `expected compact chunk graph, got ${jsFiles.length} JS files`);

    const css = await bundleCss({ write: false });
    assert.ok(css.code.length > 10_000, "expected bundled CSS output");
    assert.doesNotMatch(css.code, /@import\b/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadSheetActions clears a failed import so a subsequent retry succeeds", async () => {
  const probe = `
const stand = name => new Proxy(function () {}, {
  get: (target, key) => (key === "prototype" ? target.prototype : key === Symbol.toPrimitive ? () => name : stand(name)),
  apply: () => stand(name),
  construct: () => ({})
});
for (const name of ["foundry", "CONFIG", "CONST", "game", "ui", "Hooks", "Roll", "Actor", "Item", "ChatMessage", "Combat", "Combatant", "ActiveEffect", "document", "window", "Handlebars"])
  globalThis[name] = stand(name);
const { loadSheetActions } = await import(${JSON.stringify(pathToFileURL(join(ROOT, "module/sheets/actor-sheet.mjs")).href)});
let attempts = 0;
const flaky = () => {
  attempts++;
  if (attempts === 1) return Promise.reject(new Error("transient chunk failure"));
  return Promise.resolve({ sheetActions: { recovered: true } });
};
let rejected = false;
try {
  await loadSheetActions(flaky);
} catch (error) {
  rejected = error.message === "transient chunk failure";
}
const actions = await loadSheetActions(flaky);
console.log(JSON.stringify({ attempts, rejected, recovered: actions.recovered }));
process.exit(0);
`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", probe], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout.trim().split("\n").at(-1)), {
    attempts: 2,
    rejected: true,
    recovered: true
  });
});

test("LAZY_ACTION_NAMES stays in exact parity with ACTOR_ACTIONS", async () => {
  const probe = `
const stand = name => new Proxy(function () {}, {
  get: (target, key) => (key === "then" ? undefined : key === "prototype" ? target.prototype : key === Symbol.toPrimitive ? () => name : stand(name)),
  apply: () => stand(name),
  construct: () => ({})
});
for (const name of ["foundry", "CONFIG", "CONST", "game", "ui", "Hooks", "Roll", "Actor", "Item", "ChatMessage", "Combat", "Combatant", "ActiveEffect", "document", "window", "Handlebars"])
  globalThis[name] = stand(name);
const { LAZY_ACTION_NAMES } = await import(${JSON.stringify(pathToFileURL(join(ROOT, "module/apps/actor-actions-lazy.mjs")).href)});
const { ACTOR_ACTIONS } = await import(${JSON.stringify(pathToFileURL(join(ROOT, "module/apps/actor-actions.mjs")).href)});
console.log(JSON.stringify({ lazy: [...LAZY_ACTION_NAMES].sort(), actual: Object.keys(ACTOR_ACTIONS).sort() }));
process.exit(0);
`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", probe], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const { lazy, actual } = JSON.parse(run.stdout.trim().split("\n").at(-1));
  assert.deepEqual(lazy, actual);
});
