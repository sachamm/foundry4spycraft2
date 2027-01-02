import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bundle, bundleCss } from "./bundle.mjs";
import { probeEntry } from "./lib/entry-probe.mjs";
import { BUNDLED_STYLES, checkPackage, stagePackage } from "./package.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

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
    const allSources = result.outputFiles
      .filter(file => file.path.endsWith(".map"))
      .flatMap(file => JSON.parse(file.text).sources);
    assert.ok(allSources.some(source => source.endsWith("module/rules/engine.mjs")));
    for (const file of result.outputFiles) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.contents);
    }
    const fromSource = probeEntry(join(ROOT, "spycraft2.mjs"));
    const fromBundle = probeEntry(outfile);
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
    const fromBundleGM = probeEntry(outfile, "gm");
    assert.equal(fromBundleGM.missionsConsoleName, "MissionsConsole");
    assert.equal(fromBundleGM.gmChunkLoaded, true);
    assert.equal(fromBundleGM.lazyUiLoaded, true);
    // Verify deferred relays (e.g. settleFeint) auto-load on first incoming player query before lazy-ui is opened.
    const fromSourceRelay = probeEntry(join(ROOT, "spycraft2.mjs"), "gm-relay");
    assert.equal(fromSourceRelay.feintRelayError, "The Feint checks are no longer there.");
    const fromBundleRelay = probeEntry(outfile, "gm-relay");
    assert.equal(fromBundleRelay.feintRelayError, "The Feint checks are no longer there.");
    assert.ok(jsFiles.length <= 12, `expected compact chunk graph, got ${jsFiles.length} JS files`);
    for (const group of ["tpl-agent", "tpl-ui", "tpl-tabs", "tpl-gc"]) {
      const tplChunk = chunkFiles.find(file => basename(file.path).startsWith(`${group}-`));
      assert.ok(tplChunk, `expected virtual precompiled template chunk for ${group}`);
      assert.match(tplChunk.text, /systems\/spycraft2\/templates\//, `expected precompiled template paths in ${group}`);
    }

    const css = await bundleCss({ write: false });
    assert.ok(css.code.length > 10_000, "expected bundled CSS output");
    assert.doesNotMatch(css.code, /@import\b/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a staged package holds what its manifest names and its entry imports, and the check names what is missing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sc2-package-"));
  try {
    // assets/ is large and packs/ is built separately; the checks below read neither.
    await stagePackage(dir, { omit: ["assets", "packs"] });
    const { listed, modules } = await checkPackage(dir, { requirePacks: false });
    for (const rel of ["spycraft2.mjs", BUNDLED_STYLES, "lang/en.json"]) assert.ok(listed.includes(rel), rel);
    assert.ok(!listed.some(rel => rel.startsWith("styles/") && rel !== BUNDLED_STYLES), "only the bundled stylesheet");
    const lazyChunks = ["gm-bootstrap", "lazy-ui"].map(name =>
      modules.find(file => file.startsWith(`chunks/${name}-`))
    );
    assert.ok(lazyChunks.every(Boolean), `expected both lazy chunks among ${JSON.stringify(modules)}`);
    const shipped = readdirSync(dir, { recursive: true }).map(file => file.replaceAll("\\", "/"));
    // The bundle replaces module/*.mjs; the data files the code fetches at run time still ship.
    assert.deepEqual(
      shipped.filter(file => file.startsWith("module/") && file.endsWith(".mjs")),
      []
    );
    assert.ok(shipped.includes("module/data/npc-packages.json"));
    assert.ok(!shipped.includes("lang/text-template.json"), "the translator template is not part of a package");

    const failsWithout = async (rel, expected) => {
      renameSync(join(dir, rel), join(dir, "set-aside"));
      try {
        await assert.rejects(
          checkPackage(dir, { requirePacks: false }),
          error => error.message.includes(expected),
          `expected the check to report "${expected}" without ${rel}`
        );
      } finally {
        renameSync(join(dir, "set-aside"), join(dir, rel));
      }
    };
    // What the Test build workflow shipped before it used the shared script: the entry without its chunks.
    await failsWithout("chunks", 'Could not resolve "./chunks/chunk-');
    // A lazy chunk is named by whichever file imports it, the entry or another chunk.
    for (const chunk of lazyChunks) await failsWithout(chunk, `/${basename(chunk)}"`);
    await failsWithout(BUNDLED_STYLES, `system.json names ${BUNDLED_STYLES}, which is not in the package.`);
    await failsWithout("lang/en.json", "system.json names lang/en.json, which is not in the package.");
    await assert.rejects(checkPackage(dir), /system\.json names the pack packs\/classes, which is missing or empty/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the package check accepts only imports a browser resolves, from inside the package", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sc2-package-"));
  try {
    const pkg = join(dir, "package");
    mkdirSync(pkg);
    writeFileSync(join(pkg, "system.json"), JSON.stringify({ esmodules: ["main.mjs"] }));
    writeFileSync(join(pkg, "main.mjs"), 'import "./dep";\nimport "../outside.mjs";\n');
    writeFileSync(join(pkg, "dep.js"), "export {};\n");
    writeFileSync(join(dir, "outside.mjs"), "export {};\n");
    await assert.rejects(checkPackage(pkg), error => {
      assert.match(error.message, /main\.mjs imports "\.\/dep", which a browser does not resolve to dep\.js/);
      assert.match(error.message, /\.\.\/outside\.mjs is imported from outside the package/);
      return true;
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("every workflow that publishes the system packages it with tools/package.mjs", () => {
  const folder = join(ROOT, ".github/workflows");
  const text = file => readFileSync(join(folder, file), "utf8");
  const publishing = readdirSync(folder).filter(file => /\bgh release upload\b/.test(text(file)));
  for (const expected of ["release.yml", "test-build.yml"]) assert.ok(publishing.includes(expected), expected);
  for (const file of publishing) {
    assert.match(text(file), /^\s*run: node tools\/package\.mjs \S+ \S+\r?$/m, file);
    // The script owns the archive and checks it; an archive a workflow builds for itself would go unchecked.
    assert.doesNotMatch(text(file), /\bzip -/, file);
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
