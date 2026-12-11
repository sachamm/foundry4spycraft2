/**
 * Pure-Node offline unit & regression tests for Track B (`tools/bench-browser/`).
 * Runs under `npm test` (including Node 22 CI without Chromium or Foundry installed).
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { evaluateCiGate } from "./bench/lib/ci.mjs";
import { createB1Server } from "./bench-browser/b1-server.mjs";
import {
  BROWSER_CI_CASE_IDS,
  buildBrowserCiBudgets,
  evaluateBrowserCiGate,
  loadBrowserCiBudgets,
  saveBrowserCiBudgets
} from "./bench-browser/lib/ci.mjs";
import { diffCdpMetrics, isRepoModuleUrl, parseTraceResults } from "./bench-browser/metrics.mjs";
import { parseArgs } from "./bench-browser/run.mjs";

const REPO_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

test("parseArgs validates modes, numeric bounds, and defaults cleanly", () => {
  const def = parseArgs([]);
  assert.equal(def.mode, "b1");
  assert.equal(def.warmup, 3);
  assert.equal(def.iters, 15);
  assert.equal(def.throttle, 1);
  assert.equal(def.trace, false);

  const ci = parseArgs(["--ci"]);
  assert.equal(ci.ci, true);
  assert.equal(ci.trace, true);
  assert.equal(ci.warmup, 1);
  assert.equal(ci.iters, 1);

  assert.throws(() => parseArgs(["--mode=nope"]), /Invalid --mode/);
  assert.throws(() => parseArgs(["--iters=0"]), /Invalid value for --iters/);
  assert.throws(() => parseArgs(["--iters=abc"]), /Invalid value for --iters/);
  assert.throws(() => parseArgs(["--warmup=-1"]), /Invalid value for --warmup/);
  assert.throws(() => parseArgs(["--throttle=0.5"]), /Invalid value for --throttle/);
  assert.throws(() => parseArgs(["--unknown-flag"]), /Unknown CLI argument/);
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
      return { env: { chromium: "136.0.7103.48" }, cases };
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

    // Chromium major change emits advisory without failing
    const chromDiff = evaluateBrowserCiGate({ ...baselineReport, env: { chromium: "137.0.0.1" } }, loaded);
    assert.equal(chromDiff.ok, true);
    assert.equal(chromDiff.advisories.length, 1);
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
  } finally {
    await srv.close();
  }
});
