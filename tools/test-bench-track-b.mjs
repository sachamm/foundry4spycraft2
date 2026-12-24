/**
 * Pure-Node offline unit & regression tests for Track B (`tools/bench-browser/`).
 * Runs under `npm test` (including Node 22 CI without Chromium or Foundry installed).
 */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import { evaluateCiGate } from "./bench/lib/ci.mjs";
import { compareCaseMetrics } from "./bench/lib/stats.mjs";
import { createB1Server } from "./bench-browser/b1-server.mjs";
import { wrapAppClassPrototype } from "./bench-browser/bench-probe/probe.mjs";
import {
  assertSafeBenchDataDir,
  BENCH_DATA_SENTINEL,
  buildFoundryStorageState,
  discoverFoundryAppPath,
  discoverFoundryDataPath,
  ensureFoundryLicense,
  expectedSnapshotMeta,
  formatFoundryCliArgs,
  isSnapshotCurrent,
  isSoftwareWebGLRenderer,
  restoreWorldSnapshot,
  saveWorldSnapshot,
  startFoundryServer
} from "./bench-browser/foundry-harness.mjs";
import {
  BROWSER_CI_CASE_IDS,
  buildBrowserCiBudgets,
  evaluateBrowserCiGate,
  loadBrowserCiBudgets,
  saveBrowserCiBudgets
} from "./bench-browser/lib/ci.mjs";
import { aggregateForkCase, compareBrowserBaselineCase } from "./bench-browser/lib/compare.mjs";
import {
  diffCdpMetrics,
  installSc2BenchInPage,
  isRepoModuleUrl,
  parseTraceResults,
  validateCaseFilter
} from "./bench-browser/metrics.mjs";
import { parseArgs } from "./bench-browser/run.mjs";
import {
  attachSocketInspector,
  captureSettleAnchor,
  createSocketInspectorState,
  parseSocketIoPacket,
  splitPollingFrames,
  waitForSettle
} from "./bench-browser/socket-inspector.mjs";
import { B1_SCENARIOS } from "./bench-browser/suites/b1.mjs";
import { assertSeededTargetWorld, B2_CASE_IDS } from "./bench-browser/suites/b2.mjs";
import { GPU_CASE_IDS } from "./bench-browser/suites/gpu.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

after(() => {
  delete globalThis.__SC2_BENCH__;
});

test("parseArgs validates modes, numeric bounds, and defaults cleanly", () => {
  const def = parseArgs([]);
  assert.equal(def.mode, "b1");
  assert.equal(def.allowMutation, false);
  const mut = parseArgs(["--mode=b2", "--allow-mutation"]);
  assert.equal(mut.allowMutation, true);
  assert.throws(
    () => parseArgs(["--mode=b2", "--seed", "--foundry-url=http://127.0.0.1:30000"]),
    /--seed cannot be combined with --foundry-url/
  );
  assert.equal(def.warmup, 3);
  assert.equal(def.iters, 15);
  assert.equal(def.throttle, 1);
  assert.equal(def.trace, false);

  const ci = parseArgs(["--ci"]);
  assert.equal(ci.ci, true);
  assert.equal(ci.trace, true);
  assert.equal(ci.warmup, 1);
  assert.equal(ci.iters, 1);

  const b2 = parseArgs(["--mode=b2", "--bundle=bundle", "--latency=80ms", "--throttle=4", "--case=b2/world-load"]);
  assert.equal(b2.mode, "b2");
  assert.equal(b2.bundle, "bundle");
  assert.equal(b2.latency, 80);
  assert.equal(b2.throttle, 4);
  assert.deepEqual(b2.cases, ["b2/world-load"]);

  const gpu = parseArgs(["--mode=gpu", "--idle-ms=5000", "--allow-software-webgl", "--trace"]);
  assert.equal(gpu.mode, "gpu");
  assert.equal(gpu.idleMs, 5000);
  assert.equal(gpu.allowSoftwareWebGL, true);
  assert.equal(gpu.trace, true);

  assert.throws(() => parseArgs(["--mode=nope"]), /Invalid --mode/);
  assert.throws(() => parseArgs(["--iters=0"]), /Invalid value for --iters/);
  assert.throws(() => parseArgs(["--iters=abc"]), /Invalid value for --iters/);
  assert.throws(() => parseArgs(["--warmup=-1"]), /Invalid value for --warmup/);
  assert.throws(() => parseArgs(["--throttle=0.5"]), /Invalid value for --throttle/);
  assert.throws(() => parseArgs(["--unknown-flag"]), /Unknown CLI argument/);
  assert.throws(() => parseArgs(["--mode=b2", "--ci"]), /only supported in Mode B1/);
  assert.throws(() => parseArgs(["--mode=gpu", "--compare=HEAD"]), /only supported in Mode B1/);
  assert.throws(() => parseArgs(["--mode=gpu", "--throttle=4"]), /not supported in --mode=gpu/);
  assert.throws(() => parseArgs(["--mode=gpu", "--foundry-url=http://127.0.0.1:30000"]), /only supported in --mode=b2/);
});

test("parseTraceResults slices strictly between sc2:start and sc2:end and filters FSL to module/", () => {
  const events = [
    { name: "sc2:start", ts: 1000 },
    { name: "sc2:end", ts: 5000 },
    // Outside window: before sc2:start (must be ignored)
    { name: "EvaluateScript", ts: 500, dur: 400 },
    {
      name: "Layout",
      ts: 600,
      dur: 300,
      args: { beginData: { stackTrace: [{ url: "http://127.0.0.1:4123/module/before.mjs", lineNumber: 1 }] } }
    },
    // Inside window
    { name: "EvaluateScript", ts: 1200, dur: 2000 },
    { name: "UpdateLayoutTree", ts: 1500, dur: 1000 },
    {
      name: "Layout",
      ts: 2000,
      dur: 1500,
      args: {
        beginData: {
          stackTrace: [
            {
              url: "http://127.0.0.1:4123/module/apps/dialog-space.mjs",
              functionName: "spaceControls",
              lineNumber: 42
            }
          ]
        }
      }
    },
    {
      name: "Layout",
      ts: 2600,
      dur: 500,
      args: {
        beginData: {
          stackTrace: [{ url: "http://127.0.0.1:4123/scripts/foundry.mjs", functionName: "render", lineNumber: 99 }]
        }
      }
    },
    { name: "Display::DrawAndSwap", ts: 4200, dur: 250 },
    // Outside window: after sc2:end (must be ignored)
    { name: "Paint", ts: 5500, dur: 900 }
  ];

  const parsed = parseTraceResults(events, { includeGpu: true });
  assert.equal(parsed.phaseMs.EvaluateScript, 2);
  assert.equal(parsed.phaseMs.UpdateLayoutTree, 1);
  assert.equal(parsed.phaseMs.Layout, 2);
  assert.equal(parsed.phaseMs.Paint, 0);

  assert.equal(parsed.fsl.totalCount, 2);
  assert.equal(parsed.fsl.moduleCount, 1);
  assert.equal(parsed.fsl.moduleMs, 1.5);
  assert.equal(parsed.fsl.topFrames.length, 1);
  assert.equal(parsed.fsl.topFrames[0].functionName, "spaceControls");
  assert.equal(parsed.gpuPhaseMs["Display::DrawAndSwap"], 0.25);

  assert.equal(isRepoModuleUrl("http://127.0.0.1:8080/module/sheets/actor-sheet.mjs"), true);
  assert.equal(isRepoModuleUrl("http://127.0.0.1:8080/systems/spycraft2/module/apps/browser.mjs"), true);
  assert.equal(isRepoModuleUrl("http://127.0.0.1:8080/scripts/foundry.mjs"), false);
});

test("diffCdpMetrics computes non-negative deltas", () => {
  const delta = diffCdpMetrics(
    { scriptMs: 10, recalcStyleMs: 5, layoutMs: 3, nodes: 100, jsHeapUsedBytes: 1000 },
    { scriptMs: 14.5, recalcStyleMs: 4, layoutMs: 7.2, nodes: 250, jsHeapUsedBytes: 2048 }
  );
  assert.deepEqual(delta, {
    scriptMs: 4.5,
    recalcStyleMs: 0,
    layoutMs: 4.2,
    nodes: 250,
    jsHeapUsedBytes: 2048
  });
});

test("a B1 checksum keeps a surface's outcome and ignores how many controls its markup has (#708)", () => {
  const checksum = id => B1_SCENARIOS.find(scenario => scenario.id === id).checksum;
  // Each case: a result as the scenario returns it, the markup counts that may change, and a fact that may not.
  const cases = [
    [
      "b1/agent-sheet-l20",
      { parts: ["rail", "play"], activeTab: "play", visibleTabs: ["play"], controls: 412 },
      ["controls"],
      { activeTab: "gear" }
    ],
    ["b1/roll-dialogs-space", { dialogs: 2, fields: 9, cleared: true }, ["fields"], { cleared: false }],
    ["b1/chat-log-200", { cards: 200, controls: 340, breakdowns: 120 }, ["controls", "breakdowns"], { cards: 199 }],
    ["b1/ui-tooltips", { enhanced: 96, iconButtons: 31 }, ["enhanced", "iconButtons"], null],
    [
      "b1/npc-and-gc-console",
      { panels: 2, combatants: 12, activeView: "play", switchedViews: [] },
      [],
      { combatants: 11 }
    ],
    ["b1/chat-search", { matches: 3, status: "3 results" }, [], { matches: 2 }],
    ["b1/browser", { rows: 40, hasPreview: true }, [], { hasPreview: false }],
    ["b1/token-movement", { splits: 4, colors: [1, 2] }, [], { splits: 3 }]
  ];
  assert.deepEqual(cases.map(([id]) => id).sort(), B1_SCENARIOS.map(scenario => scenario.id).sort());
  for (const [id, result, markupCounts, changedFact] of cases) {
    const sum = checksum(id),
      before = sum(result);
    for (const key of markupCounts) {
      assert.equal(sum({ ...result, [key]: result[key] + 1 }), before, `${id}: one more ${key}`);
      assert.equal(sum({ ...result, [key]: 1 }), before, `${id}: fewer ${key}`);
      assert.notEqual(sum({ ...result, [key]: 0 }), before, `${id}: no ${key} at all`);
    }
    if (changedFact) assert.notEqual(sum({ ...result, ...changedFact }), before, `${id}: ${Object.keys(changedFact)}`);
  }
  // A count the scenario no longer returns under that name is reported, not hashed exactly again.
  assert.throws(() => checksum("b1/agent-sheet-l20")({ parts: [], activeTab: "play", visibleTabs: [] }), /controls/);
  // Counts that come from the fixture stay exact.
  assert.notEqual(
    checksum("b1/browser")({ rows: 41, hasPreview: true }),
    checksum("b1/browser")({ rows: 40, hasPreview: true })
  );
});

test("Browser CI gate preserves Track A Node budgets and enforces FSL + DOM Nodes + checksums", () => {
  const dir = mkdtempSync(join(tmpdir(), "sc2-trackb-ci-"));
  try {
    const budgetPath = join(dir, "ci-budgets.json");
    writeFileSync(
      budgetPath,
      JSON.stringify({
        schemaVersion: 1,
        cases: {
          "engine/prep-l20": { opsPerSec: 100, minOpsPerSec: 60, checksum: "abc123" }
        }
      }),
      "utf8"
    );

    const makeReport = (overrides = {}) => {
      const cases = {};
      for (const id of BROWSER_CI_CASE_IDS) {
        cases[id] = {
          checksum: `chk-${id}`,
          trace: { fsl: { moduleCount: 2 } },
          dom: { nodes: 1000 },
          ...(overrides[id] ?? {})
        };
      }
      return { env: { chromium: "136.0.7103.48", foundryCss: false }, cases };
    };

    const baselineReport = makeReport();
    const browserBudgets = buildBrowserCiBudgets(baselineReport);
    saveBrowserCiBudgets(budgetPath, browserBudgets);

    // Track A top-level cases remained intact
    const raw = JSON.parse(readFileSync(budgetPath, "utf8"));
    assert.ok(raw.cases["engine/prep-l20"]);
    const nodeGate = evaluateCiGate({ cases: { "engine/prep-l20": { opsPerSec: 90, checksum: "abc123" } } }, raw);
    assert.equal(nodeGate.ok, true);

    const loaded = loadBrowserCiBudgets(budgetPath);
    const passGate = evaluateBrowserCiGate(baselineReport, loaded);
    assert.equal(passGate.ok, true);
    assert.equal(passGate.checksPassed, BROWSER_CI_CASE_IDS.size * 3);

    // Fails when FSL count exceeds +10% headroom
    const badFsl = evaluateBrowserCiGate(
      makeReport({ "b1/agent-sheet-l20": { trace: { fsl: { moduleCount: 9 } } } }),
      loaded
    );
    assert.equal(badFsl.ok, false);
    assert.match(badFsl.failures[0], /FSL count=9/);

    // Fails when DOM nodes exceeds budget
    const badNodes = evaluateBrowserCiGate(makeReport({ "b1/browser": { dom: { nodes: 1500 } } }), loaded);
    assert.equal(badNodes.ok, false);
    assert.match(badNodes.failures[0], /DOM Nodes=1500/);

    // Fails on checksum mismatch
    const badChecksum = evaluateBrowserCiGate(makeReport({ "b1/chat-search": { checksum: "tampered" } }), loaded);
    assert.equal(badChecksum.ok, false);
    assert.match(badChecksum.failures[0], /checksum mismatch/);

    // Fails on foundryCss mismatch
    const badFoundryCss = evaluateBrowserCiGate(
      { ...baselineReport, env: { chromium: "136.0.7103.48", foundryCss: true } },
      loaded
    );
    assert.equal(badFoundryCss.ok, false);
    assert.match(badFoundryCss.failures[0], /foundryCss mismatch/);

    // Chromium major change emits advisory without failing
    const chromDiff = evaluateBrowserCiGate(
      { ...baselineReport, env: { chromium: "137.0.0.1", foundryCss: false } },
      loaded
    );
    assert.equal(chromDiff.ok, true);
    assert.equal(chromDiff.advisories.length, 1);

    // saveBrowserCiBudgets produces valid JSON even when existing budgets have no metadata keys
    const barePath = join(dir, "bare-budgets.json");
    writeFileSync(barePath, JSON.stringify({ cases: {} }));
    saveBrowserCiBudgets(barePath, browserBudgets);
    const bareParsed = JSON.parse(readFileSync(barePath, "utf8"));
    assert.deepEqual(bareParsed.cases, {});
    assert.equal(bareParsed.browser.foundryCss, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("B1 static HTTP server serves repo ESM modules and blocks directory traversal", async () => {
  const srv = await createB1Server({
    repoRoot: REPO_ROOT,
    foundryAppPath: null,
    fixtures: { hello: "world" }
  });
  try {
    const labRes = await fetch(srv.url);
    assert.equal(labRes.status, 200);
    assert.match(await labRes.text(), /sc2-b1-stage/);

    const modRes = await fetch(`${srv.baseUrl}/module/rules/roll-pipeline.mjs`);
    assert.equal(modRes.status, 200);
    assert.match(modRes.headers.get("content-type") ?? "", /javascript/);

    const cssRes = await fetch(`${srv.baseUrl}/styles/system.bundle.css`);
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.headers.get("content-type") ?? "", /css/);

    const fxRes = await fetch(`${srv.baseUrl}/lab/fixtures.json`);
    assert.equal(fxRes.status, 200);
    assert.deepEqual(await fxRes.json(), { hello: "world" });

    const travStatus = await new Promise((resolveStatus, rejectStatus) => {
      const req = http.request({ host: "127.0.0.1", port: srv.port, path: "/../package.json", method: "GET" }, res => {
        res.resume();
        resolveStatus(res.statusCode);
      });
      req.on("error", rejectStatus);
      req.end();
    });
    assert.ok(travStatus === 403 || travStatus === 404);

    const gitStatus = await fetch(`${srv.baseUrl}/.git/HEAD`);
    assert.equal(gitStatus.status, 403);

    const sysStatus = await fetch(`${srv.baseUrl}/system.json`);
    assert.equal(sysStatus.status, 200);

    const badHostStatus = await new Promise((resolveStatus, rejectStatus) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: srv.port,
          path: "/system.json",
          method: "GET",
          headers: { Host: "evil.example:8080" }
        },
        res => {
          res.resume();
          resolveStatus(res.statusCode);
        }
      );
      req.on("error", rejectStatus);
      req.end();
    });
    assert.equal(badHostStatus, 403);
  } finally {
    await srv.close();
  }
});

test("B1 static HTTP server serves bench-browser harness from harnessRoot when repoRoot predates Track B", async () => {
  const baselineRoot = mkdtempSync(join(tmpdir(), "sc2-b1-baseline-"));
  try {
    mkdirSync(join(baselineRoot, "tools", "lib"), { recursive: true });
    mkdirSync(join(baselineRoot, "module"), { recursive: true });
    cpSync(join(REPO_ROOT, "tools", "lib", "system-css.mjs"), join(baselineRoot, "tools", "lib", "system-css.mjs"));
    cpSync(join(REPO_ROOT, "system.json"), join(baselineRoot, "system.json"));
    cpSync(join(REPO_ROOT, "styles"), join(baselineRoot, "styles"), { recursive: true });
    writeFileSync(join(baselineRoot, "module", "marker.mjs"), "export const BASELINE = true;\n");

    const srv = await createB1Server({
      repoRoot: baselineRoot,
      harnessRoot: REPO_ROOT,
      foundryAppPath: null
    });
    try {
      const shimRes = await fetch(`${srv.baseUrl}/tools/bench-browser/b1-shim.mjs`);
      assert.equal(shimRes.status, 200);
      assert.match(await shimRes.text(), /BrowserCollection/);

      const modRes = await fetch(`${srv.baseUrl}/module/marker.mjs`);
      assert.equal(modRes.status, 200);
      assert.match(await modRes.text(), /BASELINE = true/);
    } finally {
      await srv.close();
    }
  } finally {
    rmSync(baselineRoot, { recursive: true, force: true });
  }
});

test("aggregateForkCase recomputes timing across pooled comparison forks instead of keeping only final fork", () => {
  const base = aggregateForkCase({ checksum: "chk-1", timing: { median: 10, madPct: 0 } }, [
    [10],
    [10],
    [10],
    [10],
    [10]
  ]);
  const head = aggregateForkCase({ checksum: "chk-1", timing: { median: 10.1, madPct: 0 } }, [
    [20],
    [20],
    [20],
    [20],
    [10.1]
  ]);
  assert.equal(head.timing.median, 20);
  const cmp = compareCaseMetrics(base, head, { mode: "compare" });
  assert.equal(cmp.medianB, 20);
  assert.equal(cmp.pctDelta, 100);
  assert.equal(cmp.verdict, "regression");
});

test("installSc2BenchInPage filters late pre-window observer entries and drains takeRecords at endWindow", () => {
  const prevPerf = globalThis.performance;
  const prevPO = globalThis.PerformanceObserver;
  const prevSc2 = globalThis.__sc2Bench;

  let now = 100;
  const callbacks = {};
  const queued = { "long-animation-frame": [], event: [] };

  class FakePerformanceObserver {
    static supportedEntryTypes = ["long-animation-frame", "event"];
    constructor(cb) {
      this._cb = cb;
      this._type = null;
    }
    observe({ type }) {
      this._type = type;
      callbacks[type] = entries => this._cb({ getEntries: () => entries });
    }
    takeRecords() {
      const out = queued[this._type] ?? [];
      queued[this._type] = [];
      return out;
    }
  }

  globalThis.PerformanceObserver = FakePerformanceObserver;
  globalThis.performance = {
    now: () => now,
    mark: () => {}
  };

  try {
    const api = installSc2BenchInPage();
    now = 200;
    const win = api.beginWindow();
    // Simulate late delivery of a pre-window LoAF and pre-window event after beginWindow()
    callbacks["long-animation-frame"]([{ startTime: 150, duration: 90, blockingDuration: 40, scripts: [] }]);
    callbacks.event([{ name: "click", interactionId: 1, startTime: 160, duration: 24 }]);

    // Simulate in-window LoAF + buffered event still sitting in observer takeRecords() queue
    callbacks["long-animation-frame"]([{ startTime: 210, duration: 55, blockingDuration: 5, scripts: [] }]);
    queued.event.push({ name: "keydown", interactionId: 2, startTime: 215, duration: 32 });

    now = 240;
    const res = api.endWindow(win);
    assert.equal(res.loafCount, 1);
    assert.equal(res.loafMaxMs, 55);
    assert.equal(res.eventCount, 1);
    assert.equal(res.events[0].name, "keydown");
  } finally {
    globalThis.performance = prevPerf;
    globalThis.PerformanceObserver = prevPO;
    if (prevSc2 === undefined) delete globalThis.__sc2Bench;
    else globalThis.__sc2Bench = prevSc2;
  }
});

test("Socket.IO v4 parser splits polling batches, drops Engine.IO pings, and tracks ackIds", () => {
  const frames = splitPollingFrames(
    '4217["modifyDocument",{"type":"Actor","operation":{"action":"update"}}]\x1e2\x1e3'
  );
  assert.equal(frames.length, 3);

  assert.equal(parseSocketIoPacket("2"), null);
  assert.equal(parseSocketIoPacket("3"), null);

  const state = createSocketInspectorState();
  state.recordPacket("sent", '4217["modifyDocument",{"type":"Actor"}]');
  assert.equal(state.inFlightCount, 1);
  assert.equal(state.snapshot().sentFrames, 1);
  assert.equal(state.snapshot().byEvent["modifyDocument:Actor"].count, 1);

  state.recordPacket("sent", "2");
  assert.equal(state.snapshot().sentFrames, 1);

  state.recordPacket("received", '4317[{"result":{}}]');
  assert.equal(state.inFlightCount, 0);
  assert.equal(state.snapshot().receivedFrames, 1);
  assert.equal(state.snapshot().byEvent.ack.count, 1);
});

test("foundry-harness helpers classify WebGL renderers, honor FOUNDRY_APP_PATH, and stop child on startup timeout", async () => {
  assert.equal(isSoftwareWebGLRenderer("Google SwiftShader"), true);
  assert.equal(isSoftwareWebGLRenderer("llvmpipe (LLVM 15.0.7, 256 bits)"), true);
  assert.equal(isSoftwareWebGLRenderer("Microsoft Basic Render Driver"), true);
  assert.equal(isSoftwareWebGLRenderer(""), true);
  assert.equal(isSoftwareWebGLRenderer("ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11 vs_5_0 ps_5_0)"), false);

  const cli = formatFoundryCliArgs({
    dataPath: join(REPO_ROOT, ".bench-foundry-data"),
    port: 31234,
    worldId: "spycraft2-bench"
  });
  assert.ok(cli.some(a => a.startsWith("--dataPath=")));
  assert.ok(cli.includes("--port=31234"));
  assert.ok(cli.includes("--world=spycraft2-bench"));
  assert.ok(cli.includes("--noupnp"));

  const state = buildFoundryStorageState("http://127.0.0.1:31234", { noCanvas: true, maxFPS: 60, performanceMode: 0 });
  const kv = Object.fromEntries(state.origins[0].localStorage.map(e => [e.name, e.value]));
  assert.equal(kv["core.noCanvas"], "true");
  assert.equal(kv["core.maxFPS"], "60");
  assert.equal(kv["core.performanceMode"], "0");

  const tempDir = mkdtempSync(join(tmpdir(), "sc2-fake-foundry-"));
  const fakeApp = join(tempDir, "app");
  const fakeData = join(tempDir, "data");
  mkdirSync(fakeApp, { recursive: true });
  writeFileSync(join(fakeApp, "main.mjs"), "setInterval(() => {}, 1000);\n", "utf8");

  const prevEnv = process.env.FOUNDRY_APP_PATH;
  process.env.FOUNDRY_APP_PATH = fakeApp;
  try {
    assert.equal(discoverFoundryAppPath(null, { allowAutoDiscover: false }), resolve(fakeApp));
    await assert.rejects(
      () => startFoundryServer({ foundryAppPath: fakeApp, dataDir: fakeData, port: 49123, startupTimeoutMs: 200 }),
      /did not start within 200ms/
    );
  } finally {
    if (prevEnv === undefined) delete process.env.FOUNDRY_APP_PATH;
    else process.env.FOUNDRY_APP_PATH = prevEnv;
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test("bench-probe lives strictly under tools/ and uses v14 TextEditor.implementation without bare globals", () => {
  const probePath = join(REPO_ROOT, "tools", "bench-browser", "bench-probe", "probe.mjs");
  const manifestPath = join(REPO_ROOT, "tools", "bench-browser", "bench-probe", "module.json");
  const probeSrc = readFileSync(probePath, "utf8");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

  assert.equal(manifest.id, "spycraft2-bench-probe");
  assert.match(probeSrc, /foundry\??\.applications\??\.ux\??\.TextEditor\??\.implementation/);
  assert.ok(probeSrc.includes("new WeakSet()"));
  assert.equal(
    /\bTextEditor\b/.test(probeSrc.replace(/foundry\??\.applications\??\.ux\??\.TextEditor\??\.implementation/g, "")),
    false
  );
});

test("isSnapshotCurrent detects version/input staleness and restores world files cleanly", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sc2-snap-meta-"));
  try {
    const worldDir = join(dir, "Data", "worlds", "spycraft2-bench");
    const dbDir = join(worldDir, "data", "actors");
    mkdirSync(dbDir, { recursive: true });
    writeFileSync(join(worldDir, "world.json"), '{"id":"spycraft2-bench"}');
    writeFileSync(join(dbDir, "0001.ldb"), "clean-snapshot");

    const meta = expectedSnapshotMeta({ repoRoot: REPO_ROOT, foundryAppPath: null });
    assert.ok(meta.inputsHash);

    await saveWorldSnapshot(dir, "spycraft2-bench", meta);
    assert.equal(isSnapshotCurrent({ repoRoot: REPO_ROOT, foundryAppPath: null, dataDir: dir }), true);

    // Mutate live world, then restore clean snapshot.
    writeFileSync(join(worldDir, "extra-dirty-file.txt"), "dirty");
    writeFileSync(join(dbDir, "0001.ldb"), "mutated");
    await restoreWorldSnapshot(dir, "spycraft2-bench");
    assert.equal(existsSync(join(worldDir, "extra-dirty-file.txt")), false);
    assert.equal(existsSync(join(worldDir, "snapshot-meta.json")), false);
    assert.equal(readFileSync(join(dbDir, "0001.ldb"), "utf8"), "clean-snapshot");

    // Stale systemVersion
    await saveWorldSnapshot(dir, "spycraft2-bench", { ...meta, systemVersion: "0.0.0-stale" });
    assert.equal(isSnapshotCurrent({ repoRoot: REPO_ROOT, foundryAppPath: null, dataDir: dir }), false);

    // Stale inputsHash
    await saveWorldSnapshot(dir, "spycraft2-bench", { ...meta, inputsHash: "stale-hash" });
    assert.equal(isSnapshotCurrent({ repoRoot: REPO_ROOT, foundryAppPath: null, dataDir: dir }), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("socket-inspector clears stale ACKs on drain timeout or navigation and waitForSettle throws on timeout", async () => {
  class FakeCdp extends EventEmitter {
    async send() {
      return {};
    }
  }
  const cdp = new FakeCdp();
  const fakePage = {
    waitForTimeout: () => new Promise(r => setTimeout(r, 5)),
    evaluate: async () => ({ now: 1000, lastEvent: 900, lastPaint: 900, quietFor: 100, q: 100 })
  };

  const origWarn = console.warn;
  console.warn = () => {};
  const inspector = await attachSocketInspector(cdp, fakePage);
  try {
    cdp.emit("Network.webSocketFrameSent", { response: { payloadData: '4299["modifyDocument",{"type":"Actor"}]' } });
    assert.equal(inspector.inFlightCount, 1);

    // Outbound client ACK replying to a server request with the same numeric ID must not clear client's pending request.
    cdp.emit("Network.webSocketFrameSent", { response: { payloadData: '4399[{"ok":true}]' } });
    assert.equal(inspector.inFlightCount, 1);

    await assert.rejects(
      () => waitForSettle(fakePage, inspector, { timeoutMs: 25 }),
      /waitForSettle timed out after 25ms \(inFlightAcks=1, sawActivity=true, conditionMet=true pending=\[99:modifyDocument:Actor\]\)/
    );

    const optOut = await waitForSettle(fakePage, inspector, { timeoutMs: 10, throwOnTimeout: false });
    assert.equal(optOut.timedOut, true);

    const drained = await inspector.drainAndReset({ timeoutMs: 15 });
    assert.deepEqual(drained, { drained: false, clearedAcks: 1 });
    assert.equal(inspector.inFlightCount, 0);

    cdp.emit("Network.webSocketFrameSent", { response: { payloadData: '42100["modifyDocument",{"type":"Actor"}]' } });
    assert.equal(inspector.inFlightCount, 1);

    // Subframe navigation should not drop top-level in-flight tracking; top-level navigation must clear it.
    cdp.emit("Page.frameNavigated", { frame: { id: "sub", parentId: "main" } });
    assert.equal(inspector.inFlightCount, 1);

    cdp.emit("Page.frameNavigated", { frame: { id: "main" } });
    assert.equal(inspector.inFlightCount, 0);
  } finally {
    inspector.detach();
    console.warn = origWarn;
  }
});

test("wrapAppClassPrototype prevents super-call double counting and tracks rejected async phase", async () => {
  class BaseSheet {
    async _prepareContext() {
      return "base";
    }
    async _renderHTML() {
      throw new Error("render boom");
    }
  }
  class SubSheet extends BaseSheet {
    async _prepareContext() {
      return super._prepareContext();
    }
  }

  const prevSc2 = globalThis.__sc2Bench;
  wrapAppClassPrototype(BaseSheet.prototype, "BaseSheet");
  wrapAppClassPrototype(SubSheet.prototype, "SubSheet");
  try {
    globalThis.__SC2_BENCH__.resetStats();

    const sheet = new SubSheet();
    assert.equal(await sheet._prepareContext(), "base");
    await assert.rejects(() => sheet._renderHTML(), /render boom/);

    const stats = globalThis.__SC2_BENCH__.getStats();
    assert.equal(stats.appPhases._prepareContext.calls, 1);
    assert.equal(stats.appPhases._renderHTML.calls, 1);
    assert.equal(stats.byClass.SubSheet._prepareContext.calls, 1);
    assert.equal(stats.byClass.SubSheet._renderHTML.calls, 1);
    assert.equal(stats.byClass.BaseSheet, undefined);
  } finally {
    if (prevSc2 === undefined) delete globalThis.__sc2Bench;
    else globalThis.__sc2Bench = prevSc2;
  }
});

test("discoverFoundryDataPath and ensureFoundryLicense respect FOUNDRY_DATA_PATH when explicit is null", () => {
  const dir = mkdtempSync(join(tmpdir(), "sc2-data-env-"));
  const srcData = join(dir, "custom-foundry-data");
  const targetData = join(dir, "bench-data");
  mkdirSync(join(srcData, "Config"), { recursive: true });
  writeFileSync(join(srcData, "Config", "license.json"), '{"license":"test-key"}\n', "utf8");

  const prev = process.env.FOUNDRY_DATA_PATH;
  process.env.FOUNDRY_DATA_PATH = srcData;
  try {
    assert.equal(discoverFoundryDataPath(null), resolve(srcData));
    const copied = ensureFoundryLicense({ dataDir: targetData, licenseSourcePath: null });
    assert.equal(readFileSync(copied, "utf8"), '{"license":"test-key"}\n');
  } finally {
    if (prev === undefined) delete process.env.FOUNDRY_DATA_PATH;
    else process.env.FOUNDRY_DATA_PATH = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("installSc2BenchInPage schedulePaint defers lastPaintedTs until frame post-paint completes", async () => {
  const prevPerf = globalThis.performance;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevMC = globalThis.MessageChannel;
  const prevSc2 = globalThis.__sc2Bench;

  let now = 100;
  let rafQueue = [];
  globalThis.performance = { now: () => now, mark: () => {} };
  globalThis.requestAnimationFrame = cb => {
    rafQueue.push(cb);
    return rafQueue.length;
  };
  globalThis.MessageChannel = class {
    constructor() {
      this.port1 = { onmessage: null };
      this.port2 = {
        postMessage: () => {
          queueMicrotask(() => this.port1.onmessage?.({ data: null }));
        }
      };
    }
  };

  try {
    const api = installSc2BenchInPage();
    assert.equal(api.lastPaintedTs, 100);
    now = 120;
    api.schedulePaint();
    assert.equal(api.paintPending, true);
    assert.equal(api.lastPaintedTs, 100);

    now = 165;
    while (rafQueue.length) {
      const cb = rafQueue.shift();
      cb(now);
      await new Promise(r => setTimeout(r, 0));
    }
    assert.equal(api.paintPending, false);
    assert.equal(api.lastPaintedTs, 165);
  } finally {
    globalThis.performance = prevPerf;
    globalThis.requestAnimationFrame = prevRaf;
    globalThis.MessageChannel = prevMC;
    if (prevSc2 === undefined) delete globalThis.__sc2Bench;
    else globalThis.__sc2Bench = prevSc2;
  }
});

test("assertSeededTargetWorld rejects arbitrary worlds on --foundry-url unless --allow-mutation is set", () => {
  assert.throws(
    () => assertSeededTargetWorld({ worldId: "campaign-live", seeded: false }, { allowMutation: false }),
    /Refusing destructive B2 mutations against world "campaign-live"/
  );
  assert.throws(
    () => assertSeededTargetWorld({ worldId: "spycraft2-bench", seeded: false }, { allowMutation: false }),
    /Pass --allow-mutation to override/
  );
  assert.doesNotThrow(() =>
    assertSeededTargetWorld({ worldId: "campaign-live", seeded: false }, { allowMutation: true })
  );
  assert.doesNotThrow(() =>
    assertSeededTargetWorld({ worldId: "spycraft2-bench", seeded: true }, { allowMutation: false })
  );
});

test("validateCaseFilter rejects misspelled B2 and GPU scenario IDs and accepts valid lists", () => {
  assert.equal(validateCaseFilter(null, B2_CASE_IDS, "Mode B2"), null);
  assert.deepEqual(validateCaseFilter(["b2/world-load", "b2/agent-sheet"], B2_CASE_IDS, "Mode B2"), [
    "b2/world-load",
    "b2/agent-sheet"
  ]);
  assert.throws(
    () => validateCaseFilter(["b2/agent-shet"], B2_CASE_IDS, "Mode B2"),
    /Unknown Mode B2 case ID\(s\): b2\/agent-shet/
  );
  assert.throws(() => validateCaseFilter(["gpu/bad"], GPU_CASE_IDS, "GPU"), /Unknown GPU case ID\(s\): gpu\/bad/);
});

test("compareBrowserBaselineCase supports signed idle deltas and rejects mismatched idleWindowMs checksums", () => {
  const baseIdle = { regime: "idle", idleWindowMs: 10000, timing: { median: -1.5, iqr: 1.0 }, checksum: "idle-10000" };
  const regressed = { regime: "idle", idleWindowMs: 10000, timing: { median: 10.5, iqr: 1.0 }, checksum: "idle-10000" };
  const improved = { regime: "idle", idleWindowMs: 10000, timing: { median: -12.0, iqr: 1.0 }, checksum: "idle-10000" };
  const noisy = { regime: "idle", idleWindowMs: 10000, timing: { median: 0.5, iqr: 1.0 }, checksum: "idle-10000" };
  const shortWindow = { regime: "idle", idleWindowMs: 100, timing: { median: -2.0, iqr: 0.5 }, checksum: "idle-100" };

  assert.equal(compareBrowserBaselineCase(baseIdle, regressed).verdict, "regression");
  assert.equal(compareBrowserBaselineCase(baseIdle, improved).verdict, "improvement");
  assert.equal(compareBrowserBaselineCase(baseIdle, noisy).verdict, "unchanged");
  assert.equal(compareBrowserBaselineCase(baseIdle, shortWindow).verdict, "invalid-checksum");
  const warmZero = { regime: "warm", timing: { median: 0, iqr: 0 }, samples: { rawByFork: [[0]] }, checksum: "w" };
  const warmCmp = compareBrowserBaselineCase(warmZero, warmZero);
  assert.equal(warmCmp.floorMs, undefined);
});

test("assertSafeBenchDataDir rejects populated custom dirs lacking sentinel and permits benchmark dirs", () => {
  const dir = mkdtempSync(join(tmpdir(), "sc2-safe-dir-"));
  const customLive = join(dir, "live-foundry");
  const benchCustom = join(dir, "custom-bench");
  const namedBench = join(dir, ".bench-foundry-data");
  mkdirSync(join(customLive, "Config"), { recursive: true });
  writeFileSync(join(customLive, "Config", "options.json"), "{}\n", "utf8");
  mkdirSync(join(namedBench, "Data"), { recursive: true });

  try {
    assert.throws(
      () => assertSafeBenchDataDir(customLive),
      /Refusing to stage or overwrite non-benchmark Foundry data directory/
    );
    assert.equal(assertSafeBenchDataDir(benchCustom), resolve(benchCustom));
    assert.equal(existsSync(join(benchCustom, BENCH_DATA_SENTINEL)), true);
    assert.equal(assertSafeBenchDataDir(namedBench), resolve(namedBench));
    assert.equal(existsSync(join(namedBench, BENCH_DATA_SENTINEL)), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("waitForSettle requireActivity waits past stale idle windows until broadcast/activity arrives", async () => {
  const prevPerf = globalThis.performance;
  const prevSc2 = globalThis.__sc2Bench;
  let now = 500;
  let eventCount = 0;
  globalThis.performance = { now: () => now, mark: () => {} };
  const state = createSocketInspectorState({
    onEvent: () => {
      eventCount += 1;
      now += 15;
      globalThis.__sc2Bench.touchPaint();
    }
  });
  globalThis.__sc2Bench = {
    lastEventTs: 100,
    lastPaintedTs: 100,
    eventSeq: 1,
    paintPending: false,
    touchPaint() {
      this.eventSeq += 1;
      this.lastEventTs = now;
      this.lastPaintedTs = now;
    },
    afterPaint: async () => {}
  };
  const fakePage = {
    evaluate: (fn, arg) => Promise.resolve(fn(arg)),
    waitForTimeout: async () => {
      now += 10;
      if (now === 520) {
        state.recordPacket("received", '42["modifyDocument",{"type":"ChatMessage"}]');
      }
    }
  };
  try {
    const anchor = await captureSettleAnchor(fakePage, state);
    assert.equal(anchor.startTs, 500);
    now = 510;
    const res = await waitForSettle(fakePage, state, { anchor, quietMs: 25, timeoutMs: 500, requireActivity: true });
    assert.equal(eventCount, 1);
    assert.equal(res.timedOut, false);
    assert.equal(res.lastPaintedTs, 535);
    assert.equal(res.elapsedMs, 35);
  } finally {
    globalThis.performance = prevPerf;
    if (prevSc2 === undefined) delete globalThis.__sc2Bench;
    else globalThis.__sc2Bench = prevSc2;
  }
});

test("waitForSettle does not accept stale lastPaint when socket activity arrives mid-evaluate", async () => {
  const prevPerf = globalThis.performance;
  const prevSc2 = globalThis.__sc2Bench;
  let now = 500;
  let evalCount = 0;
  globalThis.performance = { now: () => now, mark: () => {} };
  const state = createSocketInspectorState();
  globalThis.__sc2Bench = {
    lastEventTs: 100,
    lastPaintedTs: 100,
    eventSeq: 1,
    paintPending: false,
    afterPaint: async () => {}
  };
  const fakePage = {
    evaluate: async (fn, arg) => {
      evalCount += 1;
      if (evalCount === 2) {
        // Simulate a socket broadcast arriving in Node mid-evaluate before the browser receives schedulePaint.
        now = 540;
        state.recordPacket("received", '42["modifyDocument",{"type":"ChatMessage"}]');
      } else if (evalCount === 3) {
        // Next poll sees the browser paint finish at t=565.
        now = 565;
        globalThis.__sc2Bench.eventSeq = 2;
        globalThis.__sc2Bench.lastEventTs = 565;
        globalThis.__sc2Bench.lastPaintedTs = 565;
      } else if (evalCount >= 4) {
        now = 620;
      }
      return fn(arg);
    },
    waitForTimeout: async () => {
      now += 10;
    }
  };
  try {
    const anchor = await captureSettleAnchor(fakePage, state);
    const res = await waitForSettle(fakePage, state, { anchor, quietMs: 25, timeoutMs: 500, requireActivity: true });
    assert.equal(res.timedOut, false);
    assert.equal(res.lastPaintedTs, 565);
    assert.equal(res.elapsedMs, 65);
  } finally {
    globalThis.performance = prevPerf;
    if (prevSc2 === undefined) delete globalThis.__sc2Bench;
    else globalThis.__sc2Bench = prevSc2;
  }
});
