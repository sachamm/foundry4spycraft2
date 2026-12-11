/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

import { buildFixtureBundle, loadFixtureBundle, REPO_ROOT, writeFixtureBundle } from "./bench/fixtures.mjs";
import { buildCiBudgets, evaluateCiGate } from "./bench/lib/ci.mjs";
import { pruneStaleCompareWorktrees, sha256File, unlinkJunctionSafe } from "./bench/lib/compare.mjs";
import {
  buildEnvelope,
  checkEnvCompatibility,
  compareCaseMetrics,
  createPrng,
  forkClusterBootstrapRatio,
  quantile,
  SCHEMA_VERSION,
  summarizeSamples
} from "./bench/lib/stats.mjs";
import { parseArgs } from "./bench/run.mjs";
import { discoverFoundryAppPath, FoundryCollection, installSheetShim } from "./bench/sheet-shim.mjs";
import { attributeEngineBreakdown, ENGINE_STEP_NAMES, getEngineCases } from "./bench/suites/engine.mjs";

test("stats.summarizeSamples enforces percentile sample-size gating", () => {
  const mkSeq = n => Array.from({ length: n }, (_, i) => i + 1);

  const s99 = summarizeSamples(mkSeq(99));
  assert.equal(s99.median, 50);
  assert.equal(s99.max, 99);
  assert.equal("p95" in s99, false);
  assert.equal("p99" in s99, false);

  const s100 = summarizeSamples(mkSeq(100));
  assert.equal("p95" in s100, true);
  assert.equal("p99" in s100, false);

  const s299 = summarizeSamples(mkSeq(299));
  assert.equal("p95" in s299, true);
  assert.equal("p99" in s299, false);

  const s300 = summarizeSamples(mkSeq(300));
  assert.equal("p95" in s300, true);
  assert.equal("p99" in s300, true);
  assert.ok(s300.p99 >= s300.p95);
  assert.ok(s300.max >= s300.p99);
});

test("stats.quantile and stats.createPrng behave deterministically", () => {
  const a = createPrng(42);
  const b = createPrng(42);
  const seqA = [a(), a(), a(), a()];
  const seqB = [b(), b(), b(), b()];
  assert.deepEqual(seqA, seqB);
  assert.equal(quantile([10, 20, 30, 40], 0.5), 25);
  assert.equal(quantile([10, 20, 30, 40], 0), 10);
  assert.equal(quantile([10, 20, 30, 40], 1), 40);
});

test("stats.buildEnvelope emits canonical schemaVersion: 1 payload", () => {
  const env = buildEnvelope({
    env: { foundryMode: "fake", bundleMode: "dev", gitSha: "abc1234", dirty: false },
    cases: { "engine/agent-l1": { timing: { median: 1 } } }
  });
  assert.equal(SCHEMA_VERSION, 1);
  assert.equal(env.schemaVersion, 1);
  assert.equal(env.env.foundryMode, "fake");
  assert.equal(env.env.chromium, null);
  assert.equal(env.env.webglRenderer, null);
  assert.equal(env.env.throttle, 1);
  assert.equal(env.env.latencyMs, 0);
  assert.ok(env.cases["engine/agent-l1"]);
});

test("stats.forkClusterBootstrapRatio and compareCaseMetrics enforce statistical + practical gates", () => {
  const sameA = [
    [10.0, 10.1, 10.0, 9.9, 10.2],
    [10.1, 9.9, 10.0, 10.1, 10.0],
    [9.9, 10.0, 10.2, 10.0, 10.1]
  ];
  const sameB = [
    [10.05, 9.95, 10.1, 10.0, 10.0],
    [10.0, 10.1, 9.95, 10.05, 10.0],
    [10.1, 9.95, 10.0, 10.05, 10.0]
  ];
  const bootSame = forkClusterBootstrapRatio(sameA, sameB, { resamples: 500, seed: 7 });
  assert.equal(bootSame.excludesOne, false);

  const slowB = sameA.map(row => row.map(v => Number((v * 1.1).toFixed(3))));
  const baseCase = { timing: summarizeSamples(sameA.flat()), samples: { rawByFork: sameA } };
  const head10 = { timing: summarizeSamples(slowB.flat()), samples: { rawByFork: slowB } };

  // 10% slowdown passes compare (floor 5%, delta ~1ms > 0.05ms) but not baseline (floor 15%).
  const cmpCompare = compareCaseMetrics(baseCase, head10, { mode: "compare", resamples: 500, seed: 7 });
  assert.equal(cmpCompare.statPass, true);
  assert.equal(cmpCompare.practicalPass, true);
  assert.equal(cmpCompare.verdict, "regression");

  const cmpBaseline = compareCaseMetrics(baseCase, head10, { mode: "baseline", resamples: 500, seed: 7 });
  assert.equal(cmpBaseline.statPass, true);
  assert.equal(cmpBaseline.practicalPass, false);
  assert.equal(cmpBaseline.verdict, "unchanged");

  // Sub-50us absolute deltas must never trip practical regression even if pctDelta is large.
  const microA = [
    [0.02, 0.02, 0.02, 0.02],
    [0.021, 0.02, 0.019, 0.02]
  ];
  const microB = [
    [0.03, 0.031, 0.03, 0.029],
    [0.031, 0.03, 0.03, 0.03]
  ];
  const cmpMicro = compareCaseMetrics(
    { timing: summarizeSamples(microA.flat()), samples: { rawByFork: microA } },
    { timing: summarizeSamples(microB.flat()), samples: { rawByFork: microB } },
    { mode: "compare", resamples: 400, seed: 9 }
  );
  assert.equal(cmpMicro.statPass, true);
  assert.equal(cmpMicro.practicalPass, false);
  assert.equal(cmpMicro.verdict, "unchanged");

  // Faster timing with a mismatched output checksum must be rejected rather than reported as an improvement.
  const fastB = sameA.map(row => row.map(v => Number((v * 0.5).toFixed(3))));
  const cmpBadSum = compareCaseMetrics(
    { ...baseCase, checksum: '{"ok":true}' },
    { timing: summarizeSamples(fastB.flat()), samples: { rawByFork: fastB }, checksum: '{"ok":false}' },
    { mode: "compare", resamples: 500, seed: 7 }
  );
  assert.equal(cmpBadSum.checksumMismatch, true);
  assert.equal(cmpBadSum.significant, false);
  assert.equal(cmpBadSum.verdict, "invalid-checksum");
});

test("stats.checkEnvCompatibility rejects foundryMode mismatch unless forced", () => {
  const denied = checkEnvCompatibility(
    { foundryMode: "fake", node: "26.0.0" },
    { foundryMode: "real", node: "26.0.0" },
    { mode: "baseline", force: false }
  );
  assert.equal(denied.ok, false);
  assert.match(denied.reason, /foundryMode mismatch/);

  const forced = checkEnvCompatibility(
    { foundryMode: "fake", node: "22.0.0", bundleMode: "dev" },
    { foundryMode: "real", node: "26.0.0", bundleMode: "prod" },
    { mode: "baseline", force: true }
  );
  assert.equal(forced.ok, true);
  assert.ok(forced.warnings.length >= 3);
});

test("fixtures.buildFixtureBundle is deterministic and serializes cleanly", () => {
  const first = buildFixtureBundle();
  const second = buildFixtureBundle();
  assert.equal(JSON.stringify(first), JSON.stringify(second));

  assert.equal(first["pack-sample-agents"].length, 16);
  assert.equal(first["engine-fixtures"].length, 3);
  assert.equal(first["combat-12"].combatants.length, 12);
  assert.equal(first["chat-log-200"].length, 200);
  assert.equal(first["agent-l20-stress"].flags.spycraft2.drained.levels, 1);
  assert.ok(typeof first["agent-l20-stress"].flags.spycraft2.drained.builds?.l19 === "object");

  const tmpDir = mkdtempSync(join(os.tmpdir(), "sc2-bench-fx-test-"));
  try {
    const file = join(tmpDir, "bundle.json");
    writeFixtureBundle(file, first);
    const loaded = loadFixtureBundle(file);
    assert.equal(loaded["agent-l20-stress"].id, first["agent-l20-stress"].id);
    assert.equal(loaded["chat-log-200"].length, 200);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("sheet-shim FoundryCollection and instrumented enrichHTML counters work without DOM", async () => {
  const col = new FoundryCollection([
    { id: "a", name: "Alpha", val: 1 },
    { id: "b", name: "Beta", val: 2 }
  ]);
  assert.equal(col.getName("Beta")?.id, "b");
  assert.deepEqual(
    [...col].map(x => x.id),
    ["a", "b"]
  );
  assert.equal(col.contents.length, 2);
  assert.deepEqual(
    col.filter(x => x.val > 1).map(x => x.id),
    ["b"]
  );
  assert.equal(
    col.some(x => x.name === "Alpha"),
    true
  );

  assert.equal(discoverFoundryAppPath(join(os.tmpdir(), "nonexistent-foundry-path-xyz")), null);

  const savedKeys = new Map();
  for (const k of ["game", "foundry", "CONFIG", "Hooks", "ui", "Actor", "Item", "Roll", "fromUuid", "fromUuidSync"]) {
    savedKeys.set(k, Object.getOwnPropertyDescriptor(globalThis, k));
  }

  const shim = await installSheetShim({ foundryAppPath: null });
  try {
    assert.equal(shim.foundryMode, "fake");
    assert.equal(Math.clamp(15, 0, 10), 10);
    assert.equal(Math.clamp(-3, 0, 10), 0);

    shim.resetEnrichStats();
    const out = await globalThis.foundry.applications.ux.TextEditor.implementation.enrichHTML("Hello — world");
    assert.equal(typeof out, "string");
    const stats = shim.getEnrichStats();
    assert.equal(stats.calls, 1);
    assert.equal(stats.bytes, Buffer.byteLength("Hello — world", "utf8"));
  } finally {
    shim.world.restore();
    for (const [k, desc] of savedKeys.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  }
});

test("engine.attributeEngineBreakdown attributes samples to the innermost step function", () => {
  assert.equal(ENGINE_STEP_NAMES.size, 15);
  const engineUrl = "file:///C:/repo/module/rules/engine.mjs";
  const profile = {
    startTime: 0,
    endTime: 10000,
    nodes: [
      { id: 1, callFrame: { functionName: "(root)", url: "" }, children: [2, 6] },
      { id: 2, callFrame: { functionName: "(idle)", url: "" }, children: [] },
      { id: 6, callFrame: { functionName: "computeAgent", url: engineUrl }, children: [7] },
      { id: 7, callFrame: { functionName: "collectBonusSources", url: engineUrl }, children: [8] },
      { id: 8, callFrame: { functionName: "deriveFinalTotals", url: engineUrl }, children: [9] },
      { id: 9, callFrame: { functionName: "sort", url: "" }, children: [] }
    ],
    samples: [2, 9, 9, 7],
    timeDeltas: [2500, 2500, 2500, 2500]
  };

  const breakdown = attributeEngineBreakdown(profile);
  assert.equal(breakdown.totalSamples, 4);
  assert.equal(breakdown.nonIdleSamples, 3);
  assert.equal(breakdown.otherNonIdleSamples, 0);
  const byName = Object.fromEntries(breakdown.steps.map(s => [s.name, s.samples]));
  assert.equal(byName.deriveFinalTotals, 2);
  assert.equal(byName.collectBonusSources, 1);
});

test("ci.evaluateCiGate enforces deterministic counters/checksums and downgrades KB/op across runtimes", () => {
  const sampleReport = {
    env: { node: "26.14.0", v8: "14.6.202.34-node.58" },
    cases: {
      "engine/agent-l1": {
        checksum: "abc",
        alloc: { kbPerOp: 100 },
        counters: { passes: 2, computeAgentCalls: 6 }
      },
      "cascades/combat-turn-advance": {
        checksum: "def",
        counters: { computeAgent: 139, sheetRender: 2 },
        bounds: {
          computeAgent: { min: 100, max: 200 },
          sheetRender: { min: 1, max: 4 }
        }
      }
    }
  };

  const budgets = buildCiBudgets(sampleReport, { headroomPct: 10 });
  assert.equal(budgets.cases["cascades/combat-turn-advance"].counters.computeAgent.min, 100);
  assert.equal(budgets.cases["cascades/combat-turn-advance"].counters.computeAgent.max, 200);
  assert.equal(budgets.cases["engine/agent-l1"].maxKbPerOp, 142);

  // Clean pass on matching runtime.
  const pass = evaluateCiGate(sampleReport, budgets);
  assert.equal(pass.ok, true);
  assert.equal(pass.sameRuntime, true);

  // Higher KB/op fails on matching runtime, but becomes advisory on a different Node/V8 runtime.
  const overMemReport = structuredClone(sampleReport);
  overMemReport.cases["engine/agent-l1"].alloc.kbPerOp = 150;
  const sameFail = evaluateCiGate(overMemReport, budgets);
  assert.equal(sameFail.ok, false);
  assert.ok(sameFail.failures.some(msg => msg.includes("maxKbPerOp") || msg.includes("KB/op")));

  overMemReport.env = { node: "22.22.2", v8: "12.4.254.21-node.22" };
  const crossRuntime = evaluateCiGate(overMemReport, budgets);
  assert.equal(crossRuntime.ok, true);
  assert.equal(crossRuntime.sameRuntime, false);
  assert.ok(crossRuntime.advisories.length >= 2);

  // Bounds / checksum failures remain hard errors even on a different Node/V8 runtime.
  overMemReport.cases["cascades/combat-turn-advance"].counters.computeAgent = 250;
  const boundFail = evaluateCiGate(overMemReport, budgets);
  assert.equal(boundFail.ok, false);
  assert.ok(boundFail.failures.some(msg => msg.includes("computeAgent=250 > max 200")));
});

test("compare utilities safely unlink junctions and prune stale temp worktrees", () => {
  const tmpDir = mkdtempSync(join(os.tmpdir(), "sc2-bench-cmp-test-"));
  try {
    const target = join(tmpDir, "real-node-modules");
    mkdirSync(target, { recursive: true });
    const sentinel = join(target, "keep.txt");
    writeFileSync(sentinel, "do not delete", "utf8");

    let unlinked = 0;
    let rmdired = 0;
    assert.equal(
      unlinkJunctionSafe(join(tmpDir, "fake-junction"), {
        existsSync: () => true,
        lstatSync: () => ({ isSymbolicLink: () => true }),
        unlinkSync: () => {
          unlinked += 1;
        },
        rmdirSync: () => {
          rmdired += 1;
        }
      }),
      true
    );
    assert.equal(unlinked, 1);
    assert.equal(rmdired, 0);

    // Windows directory-junction fallback (EPERM on unlink -> rmdirSync only on the junction entry).
    assert.equal(
      unlinkJunctionSafe(join(tmpDir, "fake-win-junction"), {
        existsSync: () => true,
        lstatSync: () => ({ isSymbolicLink: () => true }),
        unlinkSync: () => {
          const err = new Error("EPERM");
          err.code = "EPERM";
          throw err;
        },
        rmdirSync: () => {
          rmdired += 1;
        }
      }),
      true
    );
    assert.equal(rmdired, 1);
    assert.equal(unlinkJunctionSafe(join(tmpDir, "does-not-exist")), false);
    assert.equal(sha256File(sentinel) !== null, true);

    const regularDir = join(tmpDir, "plain-dir");
    mkdirSync(regularDir);
    assert.throws(() => unlinkJunctionSafe(regularDir), /Refusing to unlink non-symlink/);

    // Prepare stale dead, stale alive, stale foreign-repo, and fresh dead sc2-bench-compare-* folders.
    const repoRootDir = join(tmpDir, "this-repo");
    const foreignRepoDir = join(tmpDir, "other-repo");
    mkdirSync(repoRootDir);
    mkdirSync(foreignRepoDir);

    const staleDead = join(tmpDir, "sc2-bench-compare-100-999991");
    const staleAlive = join(tmpDir, "sc2-bench-compare-100-999992");
    const staleForeign = join(tmpDir, "sc2-bench-compare-100-999993");
    const freshDead = join(tmpDir, "sc2-bench-compare-100-999994");
    mkdirSync(staleDead);
    mkdirSync(staleAlive);
    mkdirSync(staleForeign);
    mkdirSync(freshDead);

    writeFileSync(`${staleDead}.lock`, JSON.stringify({ pid: 999991, repoRoot: resolve(repoRootDir) }), "utf8");
    writeFileSync(`${staleAlive}.lock`, JSON.stringify({ pid: 999992, repoRoot: resolve(repoRootDir) }), "utf8");
    writeFileSync(`${staleForeign}.lock`, JSON.stringify({ pid: 999993, repoRoot: resolve(foreignRepoDir) }), "utf8");
    writeFileSync(`${freshDead}.lock`, JSON.stringify({ pid: 999994, repoRoot: resolve(repoRootDir) }), "utf8");

    const oldTime = new Date(Date.now() - 60 * 60 * 1000);
    utimesSync(staleDead, oldTime, oldTime);
    utimesSync(staleAlive, oldTime, oldTime);
    utimesSync(staleForeign, oldTime, oldTime);

    const removed = pruneStaleCompareWorktrees(repoRootDir, {
      tmpBase: tmpDir,
      maxAgeMs: 15 * 60 * 1000,
      nowMs: Date.now(),
      isPidAlive: pid => pid === 999992
    });
    assert.equal(removed, 1);
    assert.equal(existsSync(staleDead), false);
    assert.equal(existsSync(`${staleDead}.lock`), false);
    assert.equal(existsSync(staleAlive), true);
    assert.equal(existsSync(staleForeign), true);
    assert.equal(existsSync(freshDead), true);
    assert.equal(sha256File(sentinel) !== null, true);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("engine/mixed-party-polymorphic executes the entire 5-actor party even when count = 1", async () => {
  const fixtures = buildFixtureBundle(REPO_ROOT);
  const cases = await getEngineCases({ fixtures, targetRoot: REPO_ROOT, shim: { foundryMode: "fake" } });
  const mixed = cases.find(c => c.id === "engine/mixed-party-polymorphic");
  const pool = mixed.preparePool(1);
  assert.equal(pool.length, 1);
  assert.equal(pool[0].length, 5);
  const results = mixed.run(pool[0]);
  assert.equal(results.length, 5);
  assert.equal(results[2].drainedState?.effectiveLevel, 19);
  assert.equal(JSON.parse(mixed.checksum(results)).length, 5);
});

test("rolls/startup-contributors defers contributor imports until cold run()", () => {
  const tmpDir = mkdtempSync(join(os.tmpdir(), "sc2-bench-rolls-cold-"));
  const fxFile = join(tmpDir, "fixtures.json");
  try {
    writeFixtureBundle(fxFile, buildFixtureBundle(REPO_ROOT));
    // Read serialized fixtures via JSON.parse (just like run.mjs --worker) so fixtures.mjs is never loaded in cold mode.
    const coldProbe = `
      import { readFileSync } from "node:fs";
      import { installSheetShim } from "./tools/bench/sheet-shim.mjs";
      import { getRollCases } from "./tools/bench/suites/rolls.mjs";
      const shim = await installSheetShim({ foundryAppPath: null });
      const fixtures = JSON.parse(readFileSync(process.env.SC2_FX, "utf8"));
      const cases = await getRollCases({ fixtures, targetRoot: process.cwd(), shim });
      const cold = cases.find(c => c.id === "rolls/startup-contributors");
      const { rollPipeline } = await import("./module/rules/roll-pipeline.mjs");
      const before = rollPipeline.ids.length;
      const res = await cold.run();
      console.log(JSON.stringify({ before, after: res.count }));
    `;
    const raw = execFileSync(process.execPath, ["--input-type=module", "-e", coldProbe], {
      cwd: REPO_ROOT,
      env: { ...process.env, SC2_FX: fxFile },
      encoding: "utf8"
    }).trim();
    const parsed = JSON.parse(raw);
    assert.equal(parsed.before, 0);
    assert.ok(parsed.after > 300);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cascades prepare world setup outside the measured run() window", async () => {
  const probe = `
    import { installSheetShim } from "./tools/bench/sheet-shim.mjs";
    import { buildFixtureBundle } from "./tools/bench/fixtures.mjs";
    import { getCascadeCases } from "./tools/bench/suites/cascades.mjs";
    const shim = await installSheetShim({ foundryAppPath: null });
    const fixtures = buildFixtureBundle();
    const cases = await getCascadeCases({ fixtures, targetRoot: process.cwd(), shim });
    const gmLock = cases.find(c => c.id === "cascades/transactions-lock-gm");
    await gmLock.prepareOnce();
    const pool = await gmLock.preparePool(1);
    const t0 = process.hrtime.bigint();
    const res = await gmLock.run(pool[0]);
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(JSON.stringify({ ms, computeAgent: res.computeAgent, prepareData: res.prepareData }));
    process.exit(0);
  `;
  const raw = execFileSync(process.execPath, ["--input-type=module", "-e", probe], {
    cwd: REPO_ROOT,
    encoding: "utf8"
  })
    .trim()
    .split(/\r?\n/)
    .pop();
  const parsed = JSON.parse(raw);
  assert.equal(parsed.computeAgent, 0);
  assert.ok(parsed.prepareData <= 1);
  assert.ok(parsed.ms < 250, `Expected scenario-only transactions-lock-gm < 250ms, got ${parsed.ms}ms`);
});

test("run.parseArgs parses Track A CLI flags cleanly", () => {
  const parsed = parseArgs([
    "--quick",
    "--suite=engine,cascades",
    "--case=agent-l1",
    "--forks=3",
    "--breakdown",
    "--profile",
    "--compare",
    "--ref=main",
    "--target-root=C:/tmp/wt",
    "--force"
  ]);
  assert.equal(parsed.quick, true);
  assert.deepEqual(parsed.suites, ["engine", "cascades"]);
  assert.equal(parsed.caseFilter, "agent-l1");
  assert.equal(parsed.forks, 3);
  assert.equal(parsed.breakdown, true);
  assert.equal(parsed.profile, true);
  assert.equal(parsed.compare, true);
  assert.equal(parsed.ref, "main");
  assert.equal(parsed.targetRoot, "C:/tmp/wt");
  assert.equal(parsed.force, true);
});
