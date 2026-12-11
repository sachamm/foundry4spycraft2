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

const { equal: eq, deepEqual: deq, ok, throws: thr } = assert;
const mkCase = (rawByFork, ck) => ({
  timing: summarizeSamples(rawByFork.flat()),
  samples: { rawByFork },
  ...(ck ? { checksum: ck } : {})
});
const cmp3 = (a, b, mode = "compare", s = 7) => compareCaseMetrics(a, b, { mode, resamples: 300, seed: s });
const withTmp = fn => {
  const dir = mkdtempSync(join(os.tmpdir(), "sc2-bench-t-"));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};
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
  ok(s99.median === 50 && s99.max === 99 && !("p95" in s99) && !("p99" in s99));
  ok("p95" in s100 && !("p99" in s100) && "p95" in s299 && !("p99" in s299));
  ok("p95" in s300 && "p99" in s300 && s300.p99 >= s300.p95 && s300.max >= s300.p99);
});

test("stats.quantile, createPrng, and buildEnvelope work canonically", () => {
  const [a, b] = [createPrng(42), createPrng(42)];
  deq([a(), a(), a()], [b(), b(), b()]);
  deq(
    [0, 0.5, 1].map(p => quantile([10, 20, 30, 40], p)),
    [10, 25, 40]
  );

  const env = buildEnvelope({
    env: { foundryMode: "fake", bundleMode: "dev", gitSha: "abc", dirty: false },
    cases: { "engine/agent-l1": {} }
  });
  ok(SCHEMA_VERSION === 1 && env.schemaVersion === 1 && env.env.foundryMode === "fake");
  ok(
    env.env.chromium === null &&
      env.env.webglRenderer === null &&
      env.env.throttle === 1 &&
      Boolean(env.cases["engine/agent-l1"])
  );
});

test("stats.forkClusterBootstrapRatio and compareCaseMetrics enforce statistical, practical, and checksum gates", () => {
  const sameA = [
    [10, 10.1, 10, 9.9, 10.2],
    [10.1, 9.9, 10, 10.1, 10],
    [9.9, 10, 10.2, 10, 10.1]
  ];
  const sameB = [
    [10.05, 9.95, 10.1, 10, 10],
    [10, 10.1, 9.95, 10.05, 10],
    [10.1, 9.95, 10, 10.05, 10]
  ];
  eq(forkClusterBootstrapRatio(sameA, sameB, { resamples: 500, seed: 7 }).excludesOne, false);

  const slowB = sameA.map(r => r.map(v => Number((v * 1.1).toFixed(3))));
  const c1 = cmp3(mkCase(sameA), mkCase(slowB));
  const c2 = cmp3(mkCase(sameA), mkCase(slowB), "baseline");
  ok(
    c1.statPass &&
      c1.practicalPass &&
      c1.verdict === "regression" &&
      c2.statPass &&
      !c2.practicalPass &&
      c2.verdict === "unchanged"
  );

  // Sub-50us delta and <3 forks avoid false regression; checksum mismatch always rejects.
  const uA = Array(3).fill([0.02, 0.02, 0.021, 0.019]);
  const uB = Array(3).fill([0.03, 0.031, 0.03, 0.029]);
  eq(cmp3(mkCase(uA), mkCase(uB), "compare", 9).verdict, "unchanged");
  eq(cmp3(mkCase(sameA.slice(0, 2), "ok"), mkCase(slowB.slice(0, 2), "ok")).verdict, "insufficient-forks");
  eq(cmp3(mkCase(sameA.slice(0, 2), "a"), mkCase(slowB.slice(0, 2), "b")).verdict, "invalid-checksum");

  const fastB = sameA.map(r => r.map(v => Number((v * 0.5).toFixed(3))));
  const badSum = cmp3(mkCase(sameA, "1"), mkCase(fastB, "2"));
  ok(badSum.checksumMismatch && !badSum.significant && badSum.verdict === "invalid-checksum");
});

test("stats.checkEnvCompatibility rejects foundryMode mismatch unless forced", () => {
  const denied = checkEnvCompatibility(
    { foundryMode: "fake", node: "26.0.0" },
    { foundryMode: "real", node: "26.0.0" },
    { mode: "baseline" }
  );
  ok(!denied.ok && /foundryMode mismatch/.test(denied.reason));
  const forced = checkEnvCompatibility(
    { foundryMode: "fake", node: "22.0.0", bundleMode: "dev" },
    { foundryMode: "real", node: "26.0.0", bundleMode: "prod" },
    { mode: "baseline", force: true }
  );
  ok(forced.ok && forced.warnings.length >= 3);
});

test("fixtures.buildFixtureBundle is deterministic and serializes cleanly", () => {
  const first = buildFixtureBundle();
  eq(JSON.stringify(first), JSON.stringify(buildFixtureBundle()));
  deq(
    [
      first["pack-sample-agents"].length,
      first["engine-fixtures"].length,
      first["combat-12"].combatants.length,
      first["chat-log-200"].length,
      first["agent-l20-stress"].flags.spycraft2.drained.levels
    ],
    [16, 3, 12, 200, 1]
  );
  eq(typeof first["agent-l20-stress"].flags.spycraft2.drained.builds?.l19, "object");
  withTmp(dir => {
    const file = join(dir, "bundle.json");
    writeFixtureBundle(file, first);
    const loaded = loadFixtureBundle(file);
    ok(loaded["agent-l20-stress"].id === first["agent-l20-stress"].id && loaded["chat-log-200"].length === 200);
  });
});

test("sheet-shim FoundryCollection and instrumented enrichHTML counters work without DOM", async () => {
  const col = new FoundryCollection([
    { id: "a", name: "Alpha", val: 1 },
    { id: "b", name: "Beta", val: 2 }
  ]);
  eq(col.getName("Beta")?.id, "b");
  deq(
    [...col].map(x => x.id),
    ["a", "b"]
  );
  deq(
    col.filter(x => x.val > 1).map(x => x.id),
    ["b"]
  );
  ok(col.contents.length === 2 && col.some(x => x.name === "Alpha"));
  eq(discoverFoundryAppPath(join(os.tmpdir(), "nonexistent-foundry-path-xyz")), null);

  const keys = "game foundry CONFIG Hooks ui Actor Item Roll fromUuid fromUuidSync".split(" ");
  const saved = new Map(keys.map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const shim = await installSheetShim({ foundryAppPath: null });
  try {
    ok(shim.foundryMode === "fake" && Math.clamp(15, 0, 10) === 10 && Math.clamp(-3, 0, 10) === 0);
    shim.resetEnrichStats();
    const out = await globalThis.foundry.applications.ux.TextEditor.implementation.enrichHTML("Hello — world");
    eq(typeof out, "string");
    deq(shim.getEnrichStats(), { calls: 1, bytes: Buffer.byteLength("Hello — world", "utf8") });
  } finally {
    shim.world.restore();
    for (const [k, desc] of saved.entries()) desc ? Object.defineProperty(globalThis, k, desc) : delete globalThis[k];
  }
});

test("engine.attributeEngineBreakdown attributes samples to the innermost step function", () => {
  eq(ENGINE_STEP_NAMES.size, 15);
  const url = "file:///C:/repo/module/rules/engine.mjs";
  const bd = attributeEngineBreakdown({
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
  const byName = Object.fromEntries(bd.steps.map(s => [s.name, s.samples]));
  ok(
    bd.totalSamples === 4 &&
      bd.nonIdleSamples === 3 &&
      bd.otherNonIdleSamples === 0 &&
      byName.deriveFinalTotals === 2 &&
      byName.collectBonusSources === 1
  );
});

test("ci.evaluateCiGate enforces deterministic bounds/checksums and downgrades KB/op across runtimes", () => {
  const base = {
    env: { node: "26.14.0", v8: "14.6.202.34-node.58", foundryMode: "fake" },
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
  const budgets = buildCiBudgets(base, { headroomPct: 10 });
  const cBound = budgets.cases["cascades/combat-turn-advance"].counters.computeAgent;
  ok(cBound.min === 100 && cBound.max === 200 && budgets.cases["engine/agent-l1"].maxKbPerOp === 142);
  ok(evaluateCiGate(base, budgets).ok && evaluateCiGate(base, budgets).sameRuntime);

  const over = structuredClone(base);
  over.cases["engine/agent-l1"].alloc.kbPerOp = 150;
  ok(!evaluateCiGate(over, budgets).ok && evaluateCiGate(over, budgets).failures.some(m => m.includes("KB/op")));

  over.env = { node: "22.22.2", v8: "12.4.254.21-node.22", foundryMode: "fake" };
  const cross = evaluateCiGate(over, budgets);
  ok(cross.ok && !cross.sameRuntime && cross.advisories.length >= 2);

  const opt = structuredClone(base);
  opt.cases["cascades/combat-turn-advance"].counters.computeAgent = 105;
  eq(evaluateCiGate(opt, budgets).ok, true);
  eq(cmp3(mkCase(Array(3).fill([100, 101]), "s1"), mkCase(Array(3).fill([60, 61]), "s1")).verdict, "improvement");

  const wrongMode = evaluateCiGate({ ...base, env: { ...base.env, foundryMode: "real" } }, budgets);
  ok(!wrongMode.ok && wrongMode.failures.some(m => m.includes("foundryMode mismatch")));

  over.cases["cascades/combat-turn-advance"].counters.computeAgent = 250;
  ok(evaluateCiGate(over, budgets).failures.some(m => m.includes("computeAgent=250 > max 200")));

  const miss = structuredClone(base);
  delete miss.cases["engine/agent-l1"].checksum;
  ok(evaluateCiGate(miss, budgets).failures.some(m => m.includes("missing checksum")));

  thr(() => buildCiBudgets(base, { requiredCaseIds: CI_CASE_IDS }), /missing CI case/);
  const noAlloc = structuredClone(base);
  delete noAlloc.cases["engine/agent-l1"].alloc;
  thr(() => buildCiBudgets(noAlloc, { requiredCaseIds: ["engine/agent-l1"] }), /missing alloc\.kbPerOp/);
  thr(
    () =>
      execFileSync(process.execPath, ["tools/bench/run.mjs", "--ci-update", "--case=engine/agent-l1"], {
        cwd: REPO_ROOT,
        stdio: "pipe"
      }),
    /requires unfiltered suites/
  );
});

test("compare utilities safely unlink junctions and prune only dead owned temp worktrees", () => {
  withTmp(tmpDir => {
    const sentinel = join(tmpDir, "real-node-modules", "keep.txt");
    mkdirSync(join(tmpDir, "real-node-modules"), { recursive: true });
    writeFileSync(sentinel, "keep", "utf8");

    let [unlinked, rmdired] = [0, 0];
    const linkOps = fn => ({
      existsSync: () => true,
      lstatSync: () => ({ isSymbolicLink: () => true }),
      unlinkSync: fn,
      rmdirSync: () => (rmdired += 1)
    });
    eq(
      unlinkJunctionSafe(
        join(tmpDir, "j1"),
        linkOps(() => (unlinked += 1))
      ),
      true
    );
    eq(
      unlinkJunctionSafe(
        join(tmpDir, "j2"),
        linkOps(() => {
          throw Object.assign(new Error("EPERM"), { code: "EPERM" });
        })
      ),
      true
    );
    deq([unlinked, rmdired], [1, 1]);
    eq(unlinkJunctionSafe(join(tmpDir, "missing")), false);

    const plain = join(tmpDir, "plain-dir");
    mkdirSync(plain);
    thr(() => unlinkJunctionSafe(plain), /Refusing to unlink non-symlink/);

    const [repoA, repoB] = [join(tmpDir, "this-repo"), join(tmpDir, "other-repo")];
    mkdirSync(repoA);
    mkdirSync(repoB);
    const oldTime = new Date(Date.now() - 3600000);
    const mkWt = (name, pid, root, stale, withNm = false) => {
      const d = join(tmpDir, name);
      mkdirSync(withNm ? join(d, "node_modules") : d, { recursive: true });
      writeFileSync(`${d}.lock`, JSON.stringify({ pid, repoRoot: resolve(root) }), "utf8");
      if (stale) utimesSync(d, oldTime, oldTime);
    };
    mkWt("sc2-bench-compare-100-999991", 999991, repoA, true);
    mkWt("sc2-bench-compare-100-999992", 999992, repoA, true);
    mkWt("sc2-bench-compare-100-999993", 999993, repoB, true);
    mkWt("sc2-bench-compare-100-999994", 999994, repoA, false);

    const opts = fn => ({ tmpBase: tmpDir, maxAgeMs: 900000, nowMs: Date.now(), isPidAlive: fn });
    eq(
      pruneStaleCompareWorktrees(
        repoA,
        opts(p => p === 999992)
      ),
      1
    );
    ok(
      !existsSync(join(tmpDir, "sc2-bench-compare-100-999991")) &&
        !existsSync(join(tmpDir, "sc2-bench-compare-100-999991.lock"))
    );
    for (const k of [2, 3, 4]) eq(existsSync(join(tmpDir, `sc2-bench-compare-100-99999${k}`)), true);

    mkWt("sc2-bench-compare-100-999995", 999995, repoA, true, true);
    eq(
      pruneStaleCompareWorktrees(
        repoA,
        opts(p => p === 999992)
      ),
      0
    );
    ok(existsSync(join(tmpDir, "sc2-bench-compare-100-999995", "node_modules")) && sha256File(sentinel) !== null);
  });
});

test("engine/mixed-party-polymorphic executes the entire 5-actor party even when count = 1", async () => {
  const cases = await getEngineCases({
    fixtures: buildFixtureBundle(REPO_ROOT),
    targetRoot: REPO_ROOT,
    shim: { foundryMode: "fake" }
  });
  const mixed = cases.find(c => c.id === "engine/mixed-party-polymorphic");
  const pool = mixed.preparePool(1);
  ok(pool.length === 1 && pool[0].length === 5);
  const res = mixed.run(pool[0]);
  ok(res.length === 5 && res[2].drainedState?.effectiveLevel === 19 && JSON.parse(mixed.checksum(res)).length === 5);
});

test("rolls/startup-contributors defers contributor imports until cold run()", () => {
  withTmp(dir => {
    const fxFile = join(dir, "fixtures.json");
    writeFixtureBundle(fxFile, buildFixtureBundle(REPO_ROOT));
    const parsed = evalProbe(
      'import { readFileSync } from "node:fs"; import { installSheetShim } from "./tools/bench/sheet-shim.mjs"; import { getRollCases } from "./tools/bench/suites/rolls.mjs"; await installSheetShim({ foundryAppPath: null }); const cases = await getRollCases({ fixtures: JSON.parse(readFileSync(process.env.SC2_FX, "utf8")), targetRoot: process.cwd(), shim: {} }); const { rollPipeline } = await import("./module/rules/roll-pipeline.mjs"); const before = rollPipeline.ids.length; const res = await cases.find(c => c.id === "rolls/startup-contributors").run(); console.log(JSON.stringify({ before, after: res.count }));',
      { SC2_FX: fxFile }
    );
    ok(parsed.before === 0 && parsed.after > 0);
  });
});

test("cascades prepare world setup outside the measured run() window", () => {
  const parsed = evalProbe(
    'import { installSheetShim } from "./tools/bench/sheet-shim.mjs"; import { buildFixtureBundle } from "./tools/bench/fixtures.mjs"; import { getCascadeCases } from "./tools/bench/suites/cascades.mjs"; const shim = await installSheetShim({ foundryAppPath: null }); const cases = await getCascadeCases({ fixtures: buildFixtureBundle(), targetRoot: process.cwd(), shim }); const gmLock = cases.find(c => c.id === "cascades/transactions-lock-gm"); await gmLock.prepareOnce(); const pool = await gmLock.preparePool(1); const res = await gmLock.run(pool[0]); const reset = cases.find(c => c.id === "cascades/setting-gc-state-reset"); const p1 = await reset.preparePool(1); const r1 = await reset.run(p1[0]); const p2 = await reset.preparePool(1); const r2 = await reset.run(p2[0]); console.log(JSON.stringify({ ...gmLock.counters(res), stateChecksum: gmLock.checksum(res), c1: reset.counters(r1), c2: reset.counters(r2), s1: reset.checksum(r1), s2: reset.checksum(r2) })); process.exit(0);',
    {},
    ["--import", "./tools/bench/lib/register-engine-counter.mjs"]
  );
  ok(parsed.computeAgent === 0 && parsed.prepareData <= 1 && !parsed.stateChecksum.includes("computeAgent"));
  deq(parsed.c1, parsed.c2);
  eq(parsed.s1, parsed.s2);
});

test("cascades alloc worker uses GC-inclusive HeapProfiler fallback when allocations trigger GC", () => {
  const parsed = evalProbe(
    'import { runAllocWorker } from "./tools/bench/run.mjs"; const c = { id: "c/gc", suite: "cascades", regime: "cascade", preparePool: n => Array.from({ length: n }, () => ({})), run: () => { let s = 0; for (let i = 0; i < 1200; i++) { const a = new Array(8000); a[0] = i; s += a.length; } return s; }, fingerprint: n => n | 0, checksum: String }; const res = await runAllocWorker(c, {}); console.log(JSON.stringify(res.alloc));',
    {},
    ["--expose-gc", "--max-semi-space-size=64"]
  );
  ok(parsed.method === "heap-profiler-total" && parsed.kbPerOp > 40000);
});

test("sheets warm/cold Handlebars checksums hash rendered HTML deterministically", () => {
  const parsed = evalProbe(
    'import { installSheetShim } from "./tools/bench/sheet-shim.mjs"; import { buildFixtureBundle } from "./tools/bench/fixtures.mjs"; import { getSheetCases } from "./tools/bench/suites/sheets.mjs"; const shim = await installSheetShim({ foundryAppPath: null }); const cases = await getSheetCases({ fixtures: buildFixtureBundle(), targetRoot: process.cwd(), shim }); const parts = cases.find(c => c.id === "sheets/hbs-warm-agent-parts"); await parts.prepareOnce(); const res = parts.run(parts.preparePool(1)[0]); const ck1 = parts.checksum(res); const ck2 = parts.checksum(res.slice(0, -1)); console.log(JSON.stringify({ ck1, ck2, cold: parts.checksum(["<div>x</div>"]) }));'
  );
  ok(/^[a-f0-9]{24}$/.test(parsed.ck1) && parsed.ck1 !== parsed.ck2 && parsed.ck1 !== parsed.cold);
});

test("run.parseArgs parses Track A CLI flags cleanly", () => {
  const parsed = parseArgs(
    "--quick --suite=engine,cascades --case=agent-l1 --forks=3 --breakdown --profile --compare --ref=main --target-root=C:/tmp/wt --force --fake-foundry".split(
      " "
    )
  );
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
    force: true,
    fakeFoundry: true
  };
  for (const [k, v] of Object.entries(exp)) deq(parsed[k], v);
  thr(() => parseArgs(["--forks=abc"]), /Invalid --forks/);
  thr(() => parseArgs(["--suite=sheets"]), /Unknown benchmark suite/);
});
