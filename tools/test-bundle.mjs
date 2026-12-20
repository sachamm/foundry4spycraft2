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
let initCallback = null;
const stand = name => new Proxy(function () {}, {
  get: (target, key) => {
    if (key === "prototype") return target.prototype;
    if (key === Symbol.toPrimitive) return () => name;
    if (key === Symbol.iterator) return function* () {};
    if (key === "registerSheet")
      return (_a, b, c) => registeredSheets.push((typeof b === "function" ? b.name : c?.name) ?? "");
    return stand(name);
  },
  apply: () => stand(name),
  construct: () => ({})
});
globalThis.Hooks = {
  on: name => calls.push("on:" + name),
  once: (name, fn) => {
    calls.push("once:" + name);
    if (name === "init") initCallback = fn;
  }
};
for (const name of ["foundry", "CONFIG", "CONST", "game", "ui", "Roll", "Actor", "Item", "ChatMessage", "Combat", "Combatant", "ActiveEffect", "document", "window", "Handlebars"])
  globalThis[name] = stand(name);
await import(process.argv[2]);
if (initCallback) initCallback();
console.log(JSON.stringify({ calls, registeredSheets }));
process.exit(0);
`;

function probeEntry(probe, entry) {
  const run = spawnSync(process.execPath, [probe, pathToFileURL(entry).href], { encoding: "utf8" });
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
    assert.ok(jsFiles.length <= 12, `expected compact chunk graph, got ${jsFiles.length} JS files`);

    const css = await bundleCss({ write: false });
    assert.ok(css.code.length > 10_000, "expected bundled CSS output");
    assert.doesNotMatch(css.code, /@import\b/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
