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
import { buildCiBudgets, CI_CASE_IDS, evaluateCiGate } from "./bench/lib/ci.mjs";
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

const mkCase = (rawByFork, checksum) => ({
  timing: summarizeSamples(rawByFork.flat()),
  samples: { rawByFork },
  ...(checksum ? { checksum } : {})
});
const evalProbe = (code, env = {}, flags = []) =>
  JSON.parse(
    execFileSync(process.execPath, [...flags, "--input-type=module", "-e", code], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...env },
      encoding: "utf8"
    })
      .trim()
      .split(/\r?\n/)
      .pop()
  );

test("stats.summarizeSamples enforces percentile sample-size gating", () => {
  const seq = n => Array.from({ length: n }, (_, i) => i + 1);
  const [s99, s100, s299, s300] = [99, 100, 299, 300].map(n => summarizeSamples(seq(n)));
  assert.equal(s99.median === 50 && s99.max === 99 && !("p95" in s99) && !("p99" in s99), true);
  assert.equal("p95" in s100 && !("p99" in s100) && "p95" in s299 && !("p99" in s299), true);
  assert.ok("p95" in s300 && "p99" in s300 && s300.p99 >= s300.p95 && s300.max >= s300.p99);
});

test("stats.quantile, createPrng, and buildEnvelope work canonically", () => {
  const [a, b] = [createPrng(42), createPrng(42)];
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  assert.deepEqual(
    [0, 0.5, 1].map(p => quantile([10, 20, 30, 40], p)),
    [10, 25, 40]
  );

  const env = buildEnvelope({
    env: { foundryMode: "fake", bundleMode: "dev", gitSha: "abc1234", dirty: false },
    cases: { "engine/agent-l1": {} }
  });
  assert.equal(SCHEMA_VERSION === 1 && env.schemaVersion === 1 && env.env.foundryMode === "fake", true);
  assert.equal(env.env.chromium === null && env.env.webglRenderer === null && env.env.throttle === 1, true);
  assert.ok(env.cases["engine/agent-l1"]);
});

test("stats.forkClusterBootstrapRatio and compareCaseMetrics enforce statistical, practical, and checksum gates", () => {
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
  assert.equal(forkClusterBootstrapRatio(sameA, sameB, { resamples: 500, seed: 7 }).excludesOne, false);

  const slowB = sameA.map(r => r.map(v => Number((v * 1.1).toFixed(3))));
  const cmpCompare = compareCaseMetrics(mkCase(sameA), mkCase(slowB), { mode: "compare", resamples: 500, seed: 7 });
  assert.equal(cmpCompare.statPass && cmpCompare.practicalPass && cmpCompare.verdict === "regression", true);
  const cmpBase = compareCaseMetrics(mkCase(sameA), mkCase(slowB), { mode: "baseline", resamples: 500, seed: 7 });
  assert.equal(cmpBase.statPass && !cmpBase.practicalPass && cmpBase.verdict === "unchanged", true);

  // Sub-50us delta must not trip regression even at +50%.
  const microA = [
    [0.02, 0.02, 0.02, 0.02],
    [0.021, 0.02, 0.019, 0.02]
  ];
  const microB = [
    [0.03, 0.031, 0.03, 0.029],
    [0.031, 0.03, 0.03, 0.03]
  ];
  assert.equal(
    compareCaseMetrics(mkCase(microA), mkCase(microB), { mode: "compare", resamples: 400, seed: 9 }).verdict,
    "unchanged"
  );

  // Faster timing with a mismatched output checksum must be rejected rather than reported as an improvement.
  const fastB = sameA.map(r => r.map(v => Number((v * 0.5).toFixed(3))));
  const badSum = compareCaseMetrics(mkCase(sameA, '{"ok":true}'), mkCase(fastB, '{"ok":false}'), {
    mode: "compare",
    resamples: 500,
    seed: 7
  });
  assert.equal(badSum.checksumMismatch && !badSum.significant && badSum.verdict === "invalid-checksum", true);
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
  assert.ok(forced.ok && forced.warnings.length >= 3);
});

test("fixtures.buildFixtureBundle is deterministic and serializes cleanly", () => {
  const first = buildFixtureBundle();
  assert.equal(JSON.stringify(first), JSON.stringify(buildFixtureBundle()));
  assert.deepEqual(
    [
      first["pack-sample-agents"].length,
      first["engine-fixtures"].length,
      first["combat-12"].combatants.length,
      first["chat-log-200"].length,
      first["agent-l20-stress"].flags.spycraft2.drained.levels
    ],
    [16, 3, 12, 200, 1]
  );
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
  assert.deepEqual(
    col.filter(x => x.val > 1).map(x => x.id),
    ["b"]
  );
  assert.equal(col.contents.length === 2 && col.some(x => x.name === "Alpha"), true);
  assert.equal(discoverFoundryAppPath(join(os.tmpdir(), "nonexistent-foundry-path-xyz")), null);

  const keys = ["game", "foundry", "CONFIG", "Hooks", "ui", "Actor", "Item", "Roll", "fromUuid", "fromUuidSync"];
  const saved = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const shim = await installSheetShim({ foundryAppPath: null });
  try {
    assert.equal(shim.foundryMode, "fake");
    assert.equal(Math.clamp(15, 0, 10) === 10 && Math.clamp(-3, 0, 10) === 0, true);
    shim.resetEnrichStats();
    const out = await globalThis.foundry.applications.ux.TextEditor.implementation.enrichHTML("Hello — world");
    assert.equal(typeof out, "string");
    assert.deepEqual(shim.getEnrichStats(), { calls: 1, bytes: Buffer.byteLength("Hello — world", "utf8") });
  } finally {
    shim.world.restore();
    for (const [k, desc] of saved.entries()) {
      if (desc) Object.defineProperty(globalThis, k, desc);
      else delete globalThis[k];
    }
  }
});

test("engine.attributeEngineBreakdown attributes samples to the innermost step function", () => {
  assert.equal(ENGINE_STEP_NAMES.size, 15);
  const url = "file:///C:/repo/module/rules/engine.mjs";
  const breakdown = attributeEngineBreakdown({
    startTime: 0,
    endTime: 10000,
    nodes: [
      { id: 1, callFrame: { functionName: "(root)", url: "" }, children: [2, 6] },
      { id: 2, callFrame: { functionName: "(idle)", url: "" }, children: [] },
      { id: 6, callFrame: { functionName: "computeAgent", url }, children: [7] },
      { id: 7, callFrame: { functionName: "collectBonusSources", url }, children: [8] },
      { id: 8, callFrame: { functionName: "deriveFinalTotals", url }, children: [9] },
      { id: 9, callFrame: { functionName: "sort", url: "" }, children: [] }
    ],
    samples: [2, 9, 9, 7],
    timeDeltas: [2500, 2500, 2500, 2500]
  });
  const byName = Object.fromEntries(breakdown.steps.map(s => [s.name, s.samples]));
  assert.equal(
    breakdown.totalSamples === 4 && breakdown.nonIdleSamples === 3 && breakdown.otherNonIdleSamples === 0,
    true
  );
  assert.equal(byName.deriveFinalTotals === 2 && byName.collectBonusSources === 1, true);
});

test("ci.evaluateCiGate enforces deterministic bounds/checksums and downgrades KB/op across runtimes", () => {
  const sampleReport = {
    env: { node: "26.14.0", v8: "14.6.202.34-node.58" },
    cases: {
      "engine/agent-l1": {
        regime: "warm",
        checksum: "abc",
        alloc: { kbPerOp: 100 },
        counters: { passes: 2, computeAgentCalls: 6 }
      },
      "cascades/combat-turn-advance": {
        checksum: "def",
        counters: { computeAgent: 139, sheetRender: 2 },
        bounds: { computeAgent: { min: 100, max: 200 }, sheetRender: { min: 1, max: 4 } }
      }
    }
  };
  const budgets = buildCiBudgets(sampleReport, { headroomPct: 10 });
  assert.equal(budgets.cases["cascades/combat-turn-advance"].counters.computeAgent.min, 100);
  assert.equal(budgets.cases["cascades/combat-turn-advance"].counters.computeAgent.max, 200);
  assert.equal(budgets.cases["engine/agent-l1"].maxKbPerOp, 142);

  const pass = evaluateCiGate(sampleReport, budgets);
  assert.equal(pass.ok && pass.sameRuntime, true);

  const overMem = structuredClone(sampleReport);
  overMem.cases["engine/agent-l1"].alloc.kbPerOp = 150;
  const sameFail = evaluateCiGate(overMem, budgets);
  assert.ok(!sameFail.ok && sameFail.failures.some(m => m.includes("KB/op")));

  overMem.env = { node: "22.22.2", v8: "12.4.254.21-node.22" };
  const cross = evaluateCiGate(overMem, budgets);
  assert.ok(cross.ok && !cross.sameRuntime && cross.advisories.length >= 2);

  // Counter optimization within [min, max] with unchanged scenario state checksum passes both CI and A/B gates.
  const opt = structuredClone(sampleReport);
  opt.cases["cascades/combat-turn-advance"].counters.computeAgent = 105;
  assert.equal(evaluateCiGate(opt, budgets).ok, true);
  assert.equal(
    compareCaseMetrics(
      mkCase(
        [
          [100, 101],
          [100, 101]
        ],
        "s1"
      ),
      mkCase(
        [
          [60, 61],
          [60, 61]
        ],
        "s1"
      ),
      { mode: "compare", resamples: 300, seed: 5 }
    ).verdict,
    "improvement"
  );

  overMem.cases["cascades/combat-turn-advance"].counters.computeAgent = 250;
  const boundFail = evaluateCiGate(overMem, budgets);
  assert.ok(!boundFail.ok && boundFail.failures.some(m => m.includes("computeAgent=250 > max 200")));

  const missingSum = structuredClone(sampleReport);
  delete missingSum.cases["engine/agent-l1"].checksum;
  const missFail = evaluateCiGate(missingSum, budgets);
  assert.ok(!missFail.ok && missFail.failures.some(m => m.includes("missing checksum")));

  // Partial or alloc-disabled reports must never overwrite the full CI budget catalog.
  assert.throws(() => buildCiBudgets(sampleReport, { requiredCaseIds: CI_CASE_IDS }), /missing CI case/);
  const noAllocReport = structuredClone(sampleReport);
  delete noAllocReport.cases["engine/agent-l1"].alloc;
  assert.throws(
    () => buildCiBudgets(noAllocReport, { requiredCaseIds: ["engine/agent-l1"] }),
    /missing alloc\.kbPerOp/
  );
  assert.throws(
    () =>
      execFileSync(process.execPath, ["tools/bench/run.mjs", "--ci-update", "--case=engine/agent-l1"], {
        cwd: REPO_ROOT,
        stdio: "pipe"
      }),
    /requires unfiltered suites/
  );
});

test("compare utilities safely unlink junctions and prune only dead owned temp worktrees", () => {
  const tmpDir = mkdtempSync(join(os.tmpdir(), "sc2-bench-cmp-test-"));
  try {
    const sentinel = join(tmpDir, "real-node-modules", "keep.txt");
    mkdirSync(join(tmpDir, "real-node-modules"), { recursive: true });
    writeFileSync(sentinel, "do not delete", "utf8");

    let [unlinked, rmdired] = [0, 0];
    const linkOps = unlinkSync => ({
      existsSync: () => true,
      lstatSync: () => ({ isSymbolicLink: () => true }),
      unlinkSync,
      rmdirSync: () => (rmdired += 1)
    });
    assert.equal(
      unlinkJunctionSafe(
        join(tmpDir, "j1"),
        linkOps(() => (unlinked += 1))
      ),
      true
    );
    assert.equal(
      unlinkJunctionSafe(
        join(tmpDir, "j2"),
        linkOps(() => {
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        })
      ),
      true
    );
    assert.deepEqual([unlinked, rmdired], [1, 1]);
    assert.equal(unlinkJunctionSafe(join(tmpDir, "does-not-exist")), false);

    const plainDir = join(tmpDir, "plain-dir");
    mkdirSync(plainDir);
    assert.throws(() => unlinkJunctionSafe(plainDir), /Refusing to unlink non-symlink/);

    const [repoA, repoB] = [join(tmpDir, "this-repo"), join(tmpDir, "other-repo")];
    mkdirSync(repoA);
    mkdirSync(repoB);
    const oldTime = new Date(Date.now() - 3600000);
    for (const [name, pid, root, stale] of [
      ["sc2-bench-compare-100-999991", 999991, repoA, true],
      ["sc2-bench-compare-100-999992", 999992, repoA, true],
      ["sc2-bench-compare-100-999993", 999993, repoB, true],
      ["sc2-bench-compare-100-999994", 999994, repoA, false]
    ]) {
      const d = join(tmpDir, name);
      mkdirSync(d);
      writeFileSync(`${d}.lock`, JSON.stringify({ pid, repoRoot: resolve(root) }), "utf8");
      if (stale) utimesSync(d, oldTime, oldTime);
    }
    assert.equal(
      pruneStaleCompareWorktrees(repoA, {
        tmpBase: tmpDir,
        maxAgeMs: 900000,
        nowMs: Date.now(),
        isPidAlive: p => p === 999992
      }),
      1
    );
    assert.equal(existsSync(join(tmpDir, "sc2-bench-compare-100-999991")), false);
    assert.equal(existsSync(join(tmpDir, "sc2-bench-compare-100-999991.lock")), false);
    assert.equal(existsSync(join(tmpDir, "sc2-bench-compare-100-999992")), true);
    assert.equal(existsSync(join(tmpDir, "sc2-bench-compare-100-999993")), true);
    assert.equal(existsSync(join(tmpDir, "sc2-bench-compare-100-999994")), true);
    assert.ok(sha256File(sentinel) !== null);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("engine/mixed-party-polymorphic executes the entire 5-actor party even when count = 1", async () => {
  const cases = await getEngineCases({
    fixtures: buildFixtureBundle(REPO_ROOT),
    targetRoot: REPO_ROOT,
    shim: { foundryMode: "fake" }
  });
  const mixed = cases.find(c => c.id === "engine/mixed-party-polymorphic");
  const pool = mixed.preparePool(1);
  assert.equal(pool.length === 1 && pool[0].length === 5, true);
  const results = mixed.run(pool[0]);
  assert.equal(
    results.length === 5 &&
      results[2].drainedState?.effectiveLevel === 19 &&
      JSON.parse(mixed.checksum(results)).length === 5,
    true
  );
});

test("rolls/startup-contributors defers contributor imports until cold run()", () => {
  const tmpDir = mkdtempSync(join(os.tmpdir(), "sc2-bench-rolls-cold-"));
  const fxFile = join(tmpDir, "fixtures.json");
  try {
    writeFixtureBundle(fxFile, buildFixtureBundle(REPO_ROOT));
    const parsed = evalProbe(
      'import { readFileSync } from "node:fs"; import { installSheetShim } from "./tools/bench/sheet-shim.mjs"; import { getRollCases } from "./tools/bench/suites/rolls.mjs"; await installSheetShim({ foundryAppPath: null }); const cases = await getRollCases({ fixtures: JSON.parse(readFileSync(process.env.SC2_FX, "utf8")), targetRoot: process.cwd(), shim: {} }); const { rollPipeline } = await import("./module/rules/roll-pipeline.mjs"); const before = rollPipeline.ids.length; const res = await cases.find(c => c.id === "rolls/startup-contributors").run(); console.log(JSON.stringify({ before, after: res.count }));',
      { SC2_FX: fxFile }
    );
    assert.ok(parsed.before === 0 && parsed.after > 300);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cascades prepare world setup outside the measured run() window", () => {
  const parsed = evalProbe(
    'import { installSheetShim } from "./tools/bench/sheet-shim.mjs"; import { buildFixtureBundle } from "./tools/bench/fixtures.mjs"; import { getCascadeCases } from "./tools/bench/suites/cascades.mjs"; const shim = await installSheetShim({ foundryAppPath: null }); const cases = await getCascadeCases({ fixtures: buildFixtureBundle(), targetRoot: process.cwd(), shim }); const gmLock = cases.find(c => c.id === "cascades/transactions-lock-gm"); await gmLock.prepareOnce(); const pool = await gmLock.preparePool(1); const res = await gmLock.run(pool[0]); const reset = cases.find(c => c.id === "cascades/setting-gc-state-reset"); const p1 = await reset.preparePool(1); const r1 = await reset.run(p1[0]); const p2 = await reset.preparePool(1); const r2 = await reset.run(p2[0]); console.log(JSON.stringify({ ...gmLock.counters(res), stateChecksum: gmLock.checksum(res), c1: reset.counters(r1), c2: reset.counters(r2), s1: reset.checksum(r1), s2: reset.checksum(r2) })); process.exit(0);',
    {},
    ["--import", "./tools/bench/lib/register-engine-counter.mjs"]
  );
  assert.ok(parsed.computeAgent === 0 && parsed.prepareData <= 1 && !parsed.stateChecksum.includes("computeAgent"));
  assert.deepEqual(parsed.c1, parsed.c2);
  assert.equal(parsed.s1, parsed.s2);
});

test("cascades alloc worker uses GC-inclusive HeapProfiler fallback when allocations trigger GC", () => {
  const probe =
    'import { runAllocWorker } from "./tools/bench/run.mjs"; const c = { id: "c/gc", suite: "cascades", regime: "cascade", preparePool: n => Array.from({ length: n }, () => ({})), run: () => { let s = 0; for (let i = 0; i < 1200; i++) { const a = new Array(8000); a[0] = i; s += a.length; } return s; }, fingerprint: n => n | 0, checksum: String }; const res = await runAllocWorker(c, {}); console.log(JSON.stringify(res.alloc));';
  const parsed = evalProbe(probe, {}, ["--expose-gc", "--max-semi-space-size=64"]);
  assert.equal(parsed.method, "heap-profiler-total");
  assert.ok(parsed.kbPerOp > 40000, `Expected GC-inclusive KB/op > 40000, got ${parsed.kbPerOp}`);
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
  const exp = {
    quick: true,
    suites: ["engine", "cascades"],
    caseFilter: "agent-l1",
    forks: 3,
    breakdown: true,
    profile: true,
    compare: true,
    ref: "main",
    targetRoot: "C:/tmp/wt",
    force: true
  };
  for (const [k, v] of Object.entries(exp)) assert.deepEqual(parsed[k], v);
  assert.throws(() => parseArgs(["--forks=abc"]), /Invalid --forks/);
  assert.throws(() => parseArgs(["--suite=sheets"]), /Unknown benchmark suite/);
});
