#!/usr/bin/env node
/**
 * Track A Headless Node Benchmark Orchestrator & Isolated Worker Runner.
 *
 * Usage:
 *   npm run bench
 *   npm run bench:quick
 *   npm run bench:compare -- --ref=main
 *   npm run bench:ci:node
 *   npm run bench:ci:update
 *   node tools/bench/run.mjs --suite=engine --breakdown
 *   node tools/bench/run.mjs --suite=engine --profile
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import inspector from "node:inspector";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { constants as perfConstants, PerformanceObserver } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import v8 from "node:v8";

import { buildCiBudgets, evaluateCiGate, loadCiBudgets, saveCiBudgets } from "./lib/ci.mjs";
import { createCompareWorktree } from "./lib/compare.mjs";
import { withEngineCallCounter } from "./lib/engine-counter-hook.mjs";
import { buildEnvelope, checkEnvCompatibility, compareCaseMetrics, summarizeSamples } from "./lib/stats.mjs";
import { installSheetShim } from "./sheet-shim.mjs";
import { attributeEngineBreakdown } from "./suites/engine.mjs";

const THIS_FILE = fileURLToPath(import.meta.url);
const REPO_ROOT = join(dirname(THIS_FILE), "..", "..");

function loadFixtureJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}
const COUNTER_PRELOAD = fileURLToPath(new URL("./lib/register-engine-counter.mjs", import.meta.url));
const ALL_SUITES = ["engine", "data-models", "sheets-and-templates", "rolls", "cascades"];
const CI_CASE_IDS = new Set([
  "engine/agent-l1",
  "engine/agent-l10",
  "engine/agent-l20-stress",
  "sheets/agent-prepare-context-l20",
  "sheets/npc-prepare-context-special",
  "cascades/combat-turn-advance",
  "cascades/document-mutations",
  "cascades/transactions-lock-items",
  "cascades/transactions-lock-gm",
  "cascades/setting-gc-action-dice",
  "cascades/setting-usage-periods",
  "cascades/setting-gc-state-reset"
]);

const JS_OBJECT_SPACES = new Set([
  "new_space",
  "old_space",
  "new_large_object_space",
  "large_object_space",
  "map_space"
]);

const WORKER_MARKER = "__SC2_WORKER_JSON__:";

function jsObjectHeapBytes() {
  return v8
    .getHeapSpaceStatistics()
    .filter(space => JS_OBJECT_SPACES.has(space.space_name))
    .reduce((sum, space) => sum + space.space_used_size, 0);
}

async function flushEvents() {
  await new Promise(resolve => setTimeout(resolve, 0));
  await new Promise(resolve => setTimeout(resolve, 0));
}

export function parseArgs(argv) {
  const opts = {
    suites: ALL_SUITES,
    caseFilter: null,
    forks: null,
    quick: false,
    breakdown: false,
    profile: false,
    out: null,
    json: false,
    baseline: null,
    force: false,
    compare: false,
    ref: "main",
    targetRoot: REPO_ROOT,
    fixturesFile: null,
    ci: false,
    ciUpdate: false,
    noAlloc: false,
    noGc: false,
    worker: false,
    workerMode: "warm",
    withGc: false,
    profileOut: null
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const nextVal = () => {
      if (arg.includes("=")) return arg.slice(arg.indexOf("=") + 1);
      return argv[++i];
    };
    if (arg === "--quick") opts.quick = true;
    else if (arg === "--breakdown") opts.breakdown = true;
    else if (arg === "--profile") opts.profile = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--compare") opts.compare = true;
    else if (arg === "--ci") opts.ci = true;
    else if (arg === "--ci-update") opts.ciUpdate = true;
    else if (arg === "--no-alloc") opts.noAlloc = true;
    else if (arg === "--no-gc") opts.noGc = true;
    else if (arg === "--worker") opts.worker = true;
    else if (arg === "--with-gc") opts.withGc = true;
    else if (arg === "--suite" || arg.startsWith("--suite=") || arg === "--suites" || arg.startsWith("--suites=")) {
      opts.suites = nextVal()
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
    } else if (arg === "--case" || arg.startsWith("--case=")) opts.caseFilter = nextVal();
    else if (arg === "--forks" || arg.startsWith("--forks=")) opts.forks = Math.max(1, Number(nextVal()));
    else if (arg === "--out" || arg.startsWith("--out=")) opts.out = nextVal();
    else if (arg === "--baseline" || arg.startsWith("--baseline=")) opts.baseline = nextVal();
    else if (arg === "--ref" || arg.startsWith("--ref=")) opts.ref = nextVal();
    else if (arg === "--target-root" || arg.startsWith("--target-root=")) opts.targetRoot = nextVal();
    else if (arg === "--fixtures-file" || arg.startsWith("--fixtures-file=")) opts.fixturesFile = nextVal();
    else if (arg === "--worker-mode" || arg.startsWith("--worker-mode=")) opts.workerMode = nextVal();
    else if (arg === "--profile-out" || arg.startsWith("--profile-out=")) opts.profileOut = nextVal();
  }

  return opts;
}

function gitMetadata(cwd) {
  let gitSha = null;
  let dirty = false;
  try {
    gitSha = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd, encoding: "utf8" }).trim();
    const status = execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" }).trim();
    dirty = status.length > 0;
  } catch {}
  return { gitSha, dirty };
}

async function loadSuiteCases(suites, { fixtures, targetRoot, shim, isCounterMode }) {
  const cases = [];
  const ctx = { fixtures, targetRoot, shim, isCounterMode };
  if (suites.includes("engine")) {
    const { getEngineCases } = await import("./suites/engine.mjs");
    cases.push(...(await getEngineCases(ctx)));
  }
  if (suites.includes("data-models")) {
    const { getDataModelCases } = await import("./suites/data-models.mjs");
    cases.push(...(await getDataModelCases(ctx)));
  }
  if (suites.includes("sheets-and-templates")) {
    const { getSheetCases } = await import("./suites/sheets.mjs");
    cases.push(...(await getSheetCases(ctx)));
  }
  if (suites.includes("rolls")) {
    const { getRollCases } = await import("./suites/rolls.mjs");
    cases.push(...(await getRollCases(ctx)));
  }
  if (suites.includes("cascades")) {
    const { getCascadeCases } = await import("./suites/cascades.mjs");
    cases.push(...(await getCascadeCases(ctx)));
  }
  return cases;
}

async function execCaseOp(benchCase, input) {
  return benchCase.async ? await benchCase.run(input) : benchCase.run(input);
}

async function runWarmWorker(benchCase, opts) {
  await benchCase.prepareOnce?.();
  const isCascade = benchCase.regime === "cascade";
  const skipWarmup = isCascade && (opts.quick || opts.ci || opts.ciUpdate);
  const minIters = isCascade ? 1 : opts.quick ? 15 : 50;
  const minMs = isCascade ? 0 : opts.quick ? 100 : 300;
  const maxMs = opts.quick ? 500 : 2000;

  let sink = 0;
  let checksum = null;
  let counters = null;
  let warmupIters = 0;
  const warmStart = process.hrtime.bigint();

  while (!skipWarmup) {
    const pool = await benchCase.preparePool(1);
    const res = await execCaseOp(benchCase, pool[0]);
    sink = (sink + benchCase.fingerprint(res)) | 0;
    if (warmupIters === 0) {
      checksum = benchCase.checksum(res);
      if (typeof benchCase.counters === "function") counters = benchCase.counters(res);
    }
    warmupIters += 1;
    const elapsedMs = Number(process.hrtime.bigint() - warmStart) / 1e6;
    if ((warmupIters >= minIters && elapsedMs >= minMs) || elapsedMs >= maxMs) break;
  }

  // Calibrate batch size B so each timed batch spans >= 5 ms (target 5-15 ms, minimum 1).
  let batchSize = 1;
  let singleOpMs = 0;
  if (!isCascade) {
    while (batchSize < 512) {
      const pool = await benchCase.preparePool(batchSize);
      const t0 = process.hrtime.bigint();
      if (benchCase.async) {
        for (let i = 0; i < batchSize; i++) {
          const res = await benchCase.run(pool[i]);
          sink = (sink + benchCase.fingerprint(res)) | 0;
        }
      } else {
        for (let i = 0; i < batchSize; i++) {
          const res = benchCase.run(pool[i]);
          sink = (sink + benchCase.fingerprint(res)) | 0;
        }
      }
      const durMs = Number(process.hrtime.bigint() - t0) / 1e6;
      singleOpMs = durMs / batchSize;
      if (durMs >= 5) break;
      batchSize *= 2;
    }
  }

  const perFork = isCascade
    ? opts.quick || opts.ci || opts.ciUpdate
      ? 1
      : 3
    : opts.quick || opts.ci || opts.ciUpdate
      ? singleOpMs > 100
        ? 3
        : singleOpMs > 20
          ? 5
          : 10
      : singleOpMs > 100
        ? 6
        : singleOpMs > 15
          ? 15
          : 40;
  const samples = [];

  for (let b = 0; b < perFork; b++) {
    const pool = await benchCase.preparePool(batchSize);
    const t0 = process.hrtime.bigint();
    if (benchCase.async) {
      for (let i = 0; i < batchSize; i++) {
        const res = await benchCase.run(pool[i]);
        sink = (sink + benchCase.fingerprint(res)) | 0;
        if (checksum === null) checksum = benchCase.checksum(res);
        if (counters === null && typeof benchCase.counters === "function") counters = benchCase.counters(res);
      }
    } else {
      for (let i = 0; i < batchSize; i++) {
        const res = benchCase.run(pool[i]);
        sink = (sink + benchCase.fingerprint(res)) | 0;
        if (checksum === null) checksum = benchCase.checksum(res);
        if (counters === null && typeof benchCase.counters === "function") counters = benchCase.counters(res);
      }
    }
    const t1 = process.hrtime.bigint();
    samples.push(Number(t1 - t0) / 1e6 / batchSize);
  }

  return { batchSize, samples, sink, checksum, counters, bounds: benchCase.bounds ?? null };
}

async function runColdWorker(benchCase) {
  const t0 = process.hrtime.bigint();
  const res = await execCaseOp(benchCase, undefined);
  const t1 = process.hrtime.bigint();
  const durMs = Number(t1 - t0) / 1e6;
  const sink = benchCase.fingerprint(res) | 0;
  const checksum = benchCase.checksum(res);
  const counters = typeof benchCase.counters === "function" ? benchCase.counters(res) : null;
  return { batchSize: 1, samples: [durMs], sink, checksum, counters, bounds: benchCase.bounds ?? null };
}

async function runCountersWorker(benchCase) {
  await benchCase.prepareOnce?.();
  if (benchCase.regime === "cold") {
    const res = await execCaseOp(benchCase, undefined);
    return {
      counters: typeof benchCase.counters === "function" ? benchCase.counters(res) : {},
      checksum: benchCase.checksum(res),
      bounds: benchCase.bounds ?? null
    };
  }
  const pool = await benchCase.preparePool(1);
  if (benchCase.suite === "engine") {
    const { result, counters } = withEngineCallCounter(() => benchCase.run(pool[0]));
    return {
      counters,
      checksum: benchCase.checksum(result),
      bounds: benchCase.bounds ?? null
    };
  }
  const res = await execCaseOp(benchCase, pool[0]);
  return {
    counters: typeof benchCase.counters === "function" ? benchCase.counters(res) : {},
    checksum: benchCase.checksum(res),
    bounds: benchCase.bounds ?? null
  };
}

function sumHeapProfileBytes(node) {
  if (!node) return 0;
  let total = node.selfSize ?? 0;
  for (const child of node.children ?? []) {
    total += sumHeapProfileBytes(child);
  }
  return total;
}

async function measureTotalAllocWithProfiler(benchCase, rounds = 3) {
  const session = new inspector.Session();
  session.connect();
  try {
    await inspectorPost(session, "HeapProfiler.enable");
    const samples = [];
    let sink = 0;
    for (let r = 0; r < rounds; r++) {
      const pool = await benchCase.preparePool(1);
      global.gc();
      global.gc();
      await flushEvents();
      await inspectorPost(session, "HeapProfiler.startSampling", {
        samplingInterval: 16384,
        includeObjectsCollectedByMinorGC: true,
        includeObjectsCollectedByMajorGC: true
      });
      const res = await execCaseOp(benchCase, pool[0]);
      sink = (sink + benchCase.fingerprint(res)) | 0;
      const { profile } = await inspectorPost(session, "HeapProfiler.stopSampling");
      samples.push(sumHeapProfileBytes(profile?.head) / 1024);
    }
    samples.sort((a, b) => a - b);
    return { kbPerOp: samples[Math.floor(samples.length / 2)] ?? 0, sink };
  } finally {
    session.disconnect();
  }
}

async function runAllocWorker(benchCase, opts) {
  if (typeof global.gc !== "function") {
    throw new Error("Allocation worker requires --expose-gc.");
  }
  await benchCase.prepareOnce?.();

  // Bounded warmup before allocation snapshot so lazy caches, FeedbackVectors, and JIT tiers stabilize.
  const warmStart = process.hrtime.bigint();
  const warmTimes = [];
  while (true) {
    const pool = await benchCase.preparePool(1);
    const t0 = process.hrtime.bigint();
    await execCaseOp(benchCase, pool[0]);
    warmTimes.push(Number(process.hrtime.bigint() - t0) / 1e6);
    const elapsedMs = Number(process.hrtime.bigint() - warmStart) / 1e6;
    if (benchCase.regime === "cascade") break;
    if (
      (warmTimes.length >= 40 && elapsedMs >= 200) ||
      (warmTimes.length >= 8 && elapsedMs >= 1000) ||
      elapsedMs >= 6000
    ) {
      break;
    }
  }
  const sortedWarm = [...warmTimes].sort((a, b) => a - b);
  const medianWarmMs = sortedWarm[Math.floor(sortedWarm.length / 2)] ?? 1;
  // Warm up v8.getHeapSpaceStatistics binding itself.
  jsObjectHeapBytes();

  const gcEvents = [];
  let recordingGc = false;
  const observer = new PerformanceObserver(list => {
    if (!recordingGc) return;
    for (const entry of list.getEntries()) {
      gcEvents.push({
        kind: entry.detail?.kind ?? 0,
        duration: entry.duration
      });
    }
  });
  observer.observe({ entryTypes: ["gc"] });

  try {
    let k =
      benchCase.regime === "cascade" ? 1 : medianWarmMs > 40 ? 1 : medianWarmMs > 10 ? 2 : benchCase.async ? 8 : 16;
    const rounds = benchCase.regime === "cascade" ? 1 : 3;
    const kbSamples = [];
    let sink = 0;
    let overflowedSemiSpace = false;

    for (let r = 0; r < rounds && !overflowedSemiSpace; r++) {
      while (k >= 1) {
        global.gc();
        global.gc();
        await flushEvents();
        const emptyBefore = jsObjectHeapBytes();
        for (let i = 0; i < k; i++) {
          sink = (sink + i) | 0;
        }
        const emptyAfter = jsObjectHeapBytes();
        const emptyDelta = Math.max(0, emptyAfter - emptyBefore);

        // Prepare clone pool BEFORE global.gc() so structuredClone neither runs in the window nor pollutes nursery.
        const pool = await benchCase.preparePool(k);
        global.gc();
        global.gc();
        await flushEvents();

        gcEvents.length = 0;
        recordingGc = true;
        const before = jsObjectHeapBytes();
        if (benchCase.async) {
          for (let i = 0; i < k; i++) {
            const res = await benchCase.run(pool[i]);
            sink = (sink + benchCase.fingerprint(res)) | 0;
          }
        } else {
          for (let i = 0; i < k; i++) {
            const res = benchCase.run(pool[i]);
            sink = (sink + benchCase.fingerprint(res)) | 0;
          }
        }
        const after = jsObjectHeapBytes();
        await flushEvents();
        recordingGc = false;

        if (gcEvents.length === 0) {
          const usedBytes = Math.max(0, after - before - emptyDelta);
          kbSamples.push(usedBytes / 1024 / k);
          break;
        }
        if (k === 1) {
          // Single invocation exceeded the semi-space; fall back to minor/major-GC-inclusive HeapProfiler sampling.
          overflowedSemiSpace = true;
          kbSamples.push(Math.max(0, after - before - emptyDelta) / 1024);
          break;
        }
        k = Math.max(1, Math.floor(k / 2));
      }
    }

    let kbPerOp = 0;
    let allocMethod = "heap-space-0gc";
    if (overflowedSemiSpace && benchCase.regime !== "cascade") {
      try {
        const profiled = await measureTotalAllocWithProfiler(benchCase, rounds);
        kbPerOp = profiled.kbPerOp;
        sink = (sink + profiled.sink) | 0;
        allocMethod = "heap-profiler-total";
      } catch {
        kbSamples.sort((a, b) => a - b);
        kbPerOp = kbSamples[Math.floor(kbSamples.length / 2)] ?? 0;
      }
    } else {
      kbSamples.sort((a, b) => a - b);
      kbPerOp = kbSamples[Math.floor(kbSamples.length / 2)] ?? 0;
    }

    let gcMinorPer1k = null;
    let gcMajorPer1k = null;
    let gcMsPer1k = null;

    if (opts.withGc && benchCase.regime !== "cascade") {
      const targetMs = 2000;
      const segSize = benchCase.async ? 10 : 50;
      let totalOpMs = 0;
      let totalOps = 0;
      let minorCount = 0;
      let majorCount = 0;
      let totalGcMs = 0;

      while (totalOpMs < targetMs) {
        const pool = await benchCase.preparePool(segSize);
        await flushEvents();
        gcEvents.length = 0;
        recordingGc = true;
        const t0 = process.hrtime.bigint();
        if (benchCase.async) {
          for (let i = 0; i < segSize; i++) {
            const res = await benchCase.run(pool[i]);
            sink = (sink + benchCase.fingerprint(res)) | 0;
          }
        } else {
          for (let i = 0; i < segSize; i++) {
            const res = benchCase.run(pool[i]);
            sink = (sink + benchCase.fingerprint(res)) | 0;
          }
        }
        const t1 = process.hrtime.bigint();
        await flushEvents();
        recordingGc = false;

        totalOpMs += Number(t1 - t0) / 1e6;
        totalOps += segSize;
        for (const ev of gcEvents) {
          totalGcMs += ev.duration;
          if (
            ev.kind === perfConstants.NODE_PERFORMANCE_GC_MINOR ||
            ev.kind === perfConstants.NODE_PERFORMANCE_GC_MINOR_MARK_SWEEP
          ) {
            minorCount += 1;
          } else if (ev.kind === perfConstants.NODE_PERFORMANCE_GC_MAJOR) {
            majorCount += 1;
          }
        }
      }

      gcMinorPer1k = totalOps > 0 ? (minorCount / totalOps) * 1000 : 0;
      gcMajorPer1k = totalOps > 0 ? (majorCount / totalOps) * 1000 : 0;
      gcMsPer1k = totalOps > 0 ? (totalGcMs / totalOps) * 1000 : 0;
    }

    return {
      alloc: {
        kbPerOp,
        method: allocMethod,
        gcMinorPer1k,
        gcMajorPer1k,
        gcMsPer1k
      },
      sink
    };
  } finally {
    observer.disconnect();
  }
}

function inspectorPost(session, method, params = {}) {
  return new Promise((resolve, reject) => {
    session.post(method, params, (err, res) => (err ? reject(err) : resolve(res)));
  });
}

async function runBreakdownWorker(benchCase) {
  await benchCase.prepareOnce?.();
  // Bounded warmup before profiling
  const warmStart = process.hrtime.bigint();
  let iters = 0;
  let sink = 0;
  let lastOpMs;
  while (true) {
    const pool = await benchCase.preparePool(1);
    const t0 = process.hrtime.bigint();
    const res = await execCaseOp(benchCase, pool[0]);
    lastOpMs = Number(process.hrtime.bigint() - t0) / 1e6;
    sink = (sink + benchCase.fingerprint(res)) | 0;
    iters += 1;
    const elapsedMs = Number(process.hrtime.bigint() - warmStart) / 1e6;
    if ((iters >= 50 && elapsedMs >= 300) || elapsedMs >= 2000) break;
  }

  const session = new inspector.Session();
  session.connect();
  try {
    await inspectorPost(session, "Profiler.enable");
    await inspectorPost(session, "Profiler.setSamplingInterval", { interval: 100 });

    const stepTotals = new Map();
    let totalSamples = 0;
    let nonIdleSamples = 0;
    let otherNonIdleSamples = 0;
    let totalDurationMs = 0;
    const segPoolSize = Math.max(1, Math.min(300, Math.round(450 / Math.max(lastOpMs, 0.5))));
    const wallStart = process.hrtime.bigint();

    while (nonIdleSamples < 10000 && Number(process.hrtime.bigint() - wallStart) / 1e6 < 5000) {
      const pool = await benchCase.preparePool(segPoolSize);
      await inspectorPost(session, "Profiler.start");
      for (let i = 0; i < segPoolSize; i++) {
        const res = await execCaseOp(benchCase, pool[i]);
        sink = (sink + benchCase.fingerprint(res)) | 0;
      }
      const { profile } = await inspectorPost(session, "Profiler.stop");
      const attr = attributeEngineBreakdown(profile);
      totalSamples += attr.totalSamples;
      nonIdleSamples += attr.nonIdleSamples;
      otherNonIdleSamples += attr.otherNonIdleSamples;
      totalDurationMs += attr.durationMs;
      for (const s of attr.steps) {
        stepTotals.set(s.name, (stepTotals.get(s.name) ?? 0) + s.samples);
      }
    }

    const steps = [...stepTotals.entries()]
      .map(([name, samples]) => ({
        name,
        samples,
        pctOfNonIdle: nonIdleSamples > 0 ? (samples / nonIdleSamples) * 100 : 0
      }))
      .sort((a, b) => b.samples - a.samples);

    return {
      breakdown: {
        totalSamples,
        nonIdleSamples,
        otherNonIdleSamples,
        durationMs: totalDurationMs,
        effectiveIntervalUs: totalSamples > 0 ? (totalDurationMs * 1000) / totalSamples : 0,
        steps
      },
      sink
    };
  } finally {
    session.disconnect();
  }
}

async function runProfileWorker(benchCase, opts) {
  await benchCase.prepareOnce?.();
  const warmStart = process.hrtime.bigint();
  let iters = 0;
  let sink = 0;
  while (true) {
    const pool = await benchCase.preparePool(1);
    const res = await execCaseOp(benchCase, pool[0]);
    sink = (sink + benchCase.fingerprint(res)) | 0;
    iters += 1;
    const elapsedMs = Number(process.hrtime.bigint() - warmStart) / 1e6;
    if ((iters >= 50 && elapsedMs >= 300) || elapsedMs >= 1500) break;
  }

  const count = benchCase.regime === "cascade" ? 1 : 60;
  const pool = await benchCase.preparePool(count);

  const session = new inspector.Session();
  session.connect();
  try {
    await inspectorPost(session, "Profiler.enable");
    await inspectorPost(session, "Profiler.setSamplingInterval", { interval: 100 });
    await inspectorPost(session, "Profiler.start");
    if (benchCase.async) {
      for (let i = 0; i < count; i++) {
        const res = await benchCase.run(pool[i]);
        sink = (sink + benchCase.fingerprint(res)) | 0;
      }
    } else {
      for (let i = 0; i < count; i++) {
        const res = benchCase.run(pool[i]);
        sink = (sink + benchCase.fingerprint(res)) | 0;
      }
    }
    const { profile } = await inspectorPost(session, "Profiler.stop");
    if (opts.profileOut) {
      mkdirSync(join(opts.profileOut, ".."), { recursive: true });
      writeFileSync(opts.profileOut, JSON.stringify(profile), "utf8");
    }
    return { profileOut: opts.profileOut, samples: profile?.samples?.length ?? 0, sink };
  } finally {
    session.disconnect();
  }
}

async function runWorkerMain(opts) {
  const isCounterMode = opts.workerMode === "counters" || opts.suites.includes("cascades");
  const shim = await installSheetShim({ targetRoot: opts.targetRoot });
  const fixtures = loadFixtureJson(opts.fixturesFile);
  const cases = await loadSuiteCases(opts.suites, {
    fixtures,
    targetRoot: opts.targetRoot,
    shim,
    isCounterMode
  });

  const target = cases.find(c => c.id === opts.caseFilter);
  if (!target) {
    throw new Error(`Worker could not find case '${opts.caseFilter}' in targetRoot=${opts.targetRoot}`);
  }

  let payload;
  if (opts.workerMode === "cold") payload = await runColdWorker(target);
  else if (opts.workerMode === "counters") payload = await runCountersWorker(target);
  else if (opts.workerMode === "alloc") payload = await runAllocWorker(target, opts);
  else if (opts.workerMode === "breakdown") payload = await runBreakdownWorker(target);
  else if (opts.workerMode === "profile") payload = await runProfileWorker(target, opts);
  else payload = await runWarmWorker(target, opts);

  process.stdout.write(`${WORKER_MARKER}${JSON.stringify({ ...payload, foundryMode: shim.foundryMode })}\n`, () => {
    process.exit(0);
  });
}

function spawnWorker({
  targetRoot,
  fixturesFile,
  suite,
  caseId,
  workerMode,
  quick = false,
  withGc = false,
  profileOut = null
}) {
  return new Promise((resolve, reject) => {
    const nodeFlags = workerMode === "alloc" ? ["--expose-gc", "--max-semi-space-size=64"] : [];
    if (workerMode === "counters" || suite === "cascades") {
      nodeFlags.push("--import", pathToFileURL(COUNTER_PRELOAD).href);
    }
    const args = [
      ...nodeFlags,
      THIS_FILE,
      "--worker",
      `--worker-mode=${workerMode}`,
      `--suite=${suite}`,
      `--case=${caseId}`,
      `--target-root=${targetRoot}`,
      `--fixtures-file=${fixturesFile}`
    ];
    if (quick) args.push("--quick");
    if (withGc) args.push("--with-gc");
    if (profileOut) args.push(`--profile-out=${profileOut}`);

    const child = spawn(process.execPath, args, {
      cwd: targetRoot,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", chunk => (stdout += chunk));
    child.stderr.on("data", chunk => (stderr += chunk));
    child.on("error", reject);
    child.on("close", code => {
      if (code !== 0) {
        return reject(new Error(`Worker (${workerMode} ${caseId}) exited ${code}: ${stderr.trim() || stdout.trim()}`));
      }
      const line = stdout
        .split(/\r?\n/)
        .reverse()
        .find(l => l.startsWith(WORKER_MARKER));
      if (!line) {
        return reject(new Error(`Worker (${workerMode} ${caseId}) produced no marker output.\n${stdout}\n${stderr}`));
      }
      try {
        resolve(JSON.parse(line.slice(WORKER_MARKER.length)));
      } catch (err) {
        reject(new Error(`Invalid worker JSON for ${caseId}: ${err.message}`));
      }
    });
  });
}

async function discoverCasesForRun(opts, fixturesFile) {
  const shim = await installSheetShim({ targetRoot: opts.targetRoot });
  const fixtures = loadFixtureJson(fixturesFile);
  let cases = await loadSuiteCases(opts.suites, {
    fixtures,
    targetRoot: opts.targetRoot,
    shim,
    isCounterMode: false
  });
  if (opts.ci || opts.ciUpdate) {
    cases = cases.filter(c => CI_CASE_IDS.has(c.id));
  }
  if (opts.caseFilter) {
    cases = cases.filter(c => c.id.includes(opts.caseFilter));
  }
  return {
    foundryMode: shim.foundryMode,
    catalog: cases.map(c => ({
      id: c.id,
      suite: c.suite,
      regime: c.regime,
      meta: c.meta ?? null,
      bounds: c.bounds ?? null
    }))
  };
}

function formatSummaryTable(report) {
  const lines = [
    `Spycraft Track A Benchmark (schemaVersion=${report.schemaVersion}, node=${report.env.node}, v8=${report.env.v8}, foundryMode=${report.env.foundryMode})`,
    `${"Case".padEnd(36)} ${"Regime".padEnd(8)} ${"Med (ms)".padStart(9)} ${"IQR".padStart(8)} ${"MAD%".padStart(7)} ${"Max".padStart(9)} ${"KB/op".padStart(9)} ${"Counters"}`
  ];
  for (const [id, c] of Object.entries(report.cases)) {
    const med = c.timing.median.toFixed(3);
    const iqr = c.timing.iqr.toFixed(3);
    const mad = `${c.timing.madPct.toFixed(1)}%`;
    const max = c.timing.max.toFixed(3);
    const kb = Number.isFinite(c.alloc?.kbPerOp) ? c.alloc.kbPerOp.toFixed(1) : "-";
    const cnt = c.counters ? JSON.stringify(c.counters) : "";
    lines.push(
      `${id.padEnd(36)} ${c.regime.padEnd(8)} ${med.padStart(9)} ${iqr.padStart(8)} ${mad.padStart(7)} ${max.padStart(9)} ${kb.padStart(9)} ${cnt}`
    );
  }
  return lines.join("\n");
}

async function runSingleSuiteReport(opts) {
  const tmpDir = mkdirSync(join(os.tmpdir(), `sc2-bench-fx-${process.pid}`), { recursive: true })
    ? join(os.tmpdir(), `sc2-bench-fx-${process.pid}`)
    : join(os.tmpdir(), `sc2-bench-fx-${process.pid}`);
  const fixturesFile = opts.fixturesFile ?? join(tmpDir, "fixtures.json");
  const createdTempFixtures = !opts.fixturesFile;
  if (createdTempFixtures) {
    const { buildFixtureBundle, writeFixtureBundle } = await import("./fixtures.mjs");
    writeFixtureBundle(fixturesFile, buildFixtureBundle());
  }

  try {
    const { foundryMode, catalog } = await discoverCasesForRun(opts, fixturesFile);
    const forks = opts.forks ?? (opts.ci || opts.ciUpdate || opts.quick ? 1 : 5);
    const casesOut = {};
    const breakdowns = {};

    for (const item of catalog) {
      const workerMode = item.regime === "cold" ? "cold" : "warm";
      const rawByFork = [];
      let batchSize = 1;
      let checksum = null;
      let counters = null;

      for (let f = 0; f < forks; f++) {
        const res = await spawnWorker({
          targetRoot: opts.targetRoot,
          fixturesFile,
          suite: item.suite,
          caseId: item.id,
          workerMode,
          quick: opts.quick || opts.ci || opts.ciUpdate
        });
        batchSize = res.batchSize;
        rawByFork.push(res.samples);
        if (checksum === null) checksum = res.checksum;
        if (res.counters) counters = res.counters;
      }

      if (item.suite === "engine") {
        const cntRes = await spawnWorker({
          targetRoot: opts.targetRoot,
          fixturesFile,
          suite: item.suite,
          caseId: item.id,
          workerMode: "counters"
        });
        counters = cntRes.counters;
        if (checksum === null) checksum = cntRes.checksum;
      }

      let alloc = null;
      if (!opts.noAlloc && item.regime === "warm") {
        const withGc = !opts.noGc && !opts.quick && !opts.ci && !opts.ciUpdate;
        const allocRes = await spawnWorker({
          targetRoot: opts.targetRoot,
          fixturesFile,
          suite: item.suite,
          caseId: item.id,
          workerMode: "alloc",
          withGc
        });
        alloc = allocRes.alloc;
      }

      if (opts.breakdown && item.suite === "engine") {
        const bdRes = await spawnWorker({
          targetRoot: opts.targetRoot,
          fixturesFile,
          suite: item.suite,
          caseId: item.id,
          workerMode: "breakdown"
        });
        breakdowns[item.id] = bdRes.breakdown;
      }

      if (opts.profile && item.regime !== "cold") {
        const slug = item.id.replace(/[^A-Za-z0-9_-]/g, "_");
        const profilePath = join(opts.targetRoot, ".bench-results", "profiles", `${slug}.cpuprofile`);
        await spawnWorker({
          targetRoot: opts.targetRoot,
          fixturesFile,
          suite: item.suite,
          caseId: item.id,
          workerMode: "profile",
          profileOut: profilePath
        });
      }

      const flat = rawByFork.flat();
      casesOut[item.id] = {
        regime: item.regime,
        samples: {
          forks,
          perFork: rawByFork[0]?.length ?? 0,
          batchSize,
          unit: "ms",
          rawByFork
        },
        timing: summarizeSamples(flat),
        ...(alloc ? { alloc } : {}),
        ...(counters ? { counters } : {}),
        ...(item.bounds ? { bounds: item.bounds } : {}),
        ...(item.meta ? { meta: item.meta } : {}),
        checksum
      };
    }

    const { gitSha, dirty } = gitMetadata(opts.targetRoot);
    const report = buildEnvelope({
      env: { foundryMode, gitSha, dirty },
      cases: casesOut
    });

    if (Object.keys(breakdowns).length > 0) {
      report.breakdowns = breakdowns;
    }

    return report;
  } finally {
    if (createdTempFixtures) {
      try {
        rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

async function runCompareMode(opts) {
  const ref = opts.ref || "main";
  const forks = Math.max(opts.forks ?? 5, opts.quick ? 1 : 5);
  const tmpFxDir = join(os.tmpdir(), `sc2-bench-cmp-fx-${process.pid}`);
  const fixturesFile = join(tmpFxDir, "fixtures.json");
  mkdirSync(tmpFxDir, { recursive: true });
  const { buildFixtureBundle, writeFixtureBundle } = await import("./fixtures.mjs");
  writeFixtureBundle(fixturesFile, buildFixtureBundle());

  const worktree = createCompareWorktree(REPO_ROOT, ref);
  const onSignal = () => {
    worktree.cleanup();
    try {
      rmSync(tmpFxDir, { recursive: true, force: true });
    } catch {}
    process.exit(130);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    for (const w of worktree.warnings) console.warn(`WARNING: ${w}`);

    const { foundryMode: headMode, catalog: headCatalog } = await discoverCasesForRun(opts, fixturesFile);
    const { foundryMode: baseMode, catalog: baseCatalog } = await discoverCasesForRun(
      { ...opts, targetRoot: worktree.worktreeDir },
      fixturesFile
    );
    const baseIds = new Set(baseCatalog.map(c => c.id));
    const sharedCatalog = headCatalog.filter(c => baseIds.has(c.id));

    const acc = new Map();
    for (const item of sharedCatalog) {
      acc.set(item.id, { item, rawA: [], rawB: [], allocA: null, allocB: null, checksumA: null, checksumB: null });
    }

    // Interleaved paired child forks: A_1, B_1, ..., A_R, B_R
    for (let f = 0; f < forks; f++) {
      for (const item of sharedCatalog) {
        const row = acc.get(item.id);
        const workerMode = item.regime === "cold" ? "cold" : "warm";
        const resA = await spawnWorker({
          targetRoot: worktree.worktreeDir,
          fixturesFile,
          suite: item.suite,
          caseId: item.id,
          workerMode,
          quick: opts.quick
        });
        const resB = await spawnWorker({
          targetRoot: REPO_ROOT,
          fixturesFile,
          suite: item.suite,
          caseId: item.id,
          workerMode,
          quick: opts.quick
        });
        row.rawA.push(resA.samples);
        row.rawB.push(resB.samples);
        row.checksumA ??= resA.checksum;
        row.checksumB ??= resB.checksum;
      }
    }

    if (!opts.noAlloc) {
      for (const item of sharedCatalog) {
        if (item.regime !== "warm" && item.regime !== "cascade") continue;
        const row = acc.get(item.id);
        row.allocA = (
          await spawnWorker({
            targetRoot: worktree.worktreeDir,
            fixturesFile,
            suite: item.suite,
            caseId: item.id,
            workerMode: "alloc"
          })
        ).alloc;
        row.allocB = (
          await spawnWorker({
            targetRoot: REPO_ROOT,
            fixturesFile,
            suite: item.suite,
            caseId: item.id,
            workerMode: "alloc"
          })
        ).alloc;
      }
    }

    const comparisons = {};
    let regressions = 0;
    let invalidChecksums = 0;

    console.log(`\nInterleaved A/B Compare: A=${ref}@${worktree.sha.slice(0, 12)} vs B=HEAD (forks=${forks})`);
    console.log(
      `${"Case".padEnd(36)} ${"A (ms)".padStart(8)} ${"B (ms)".padStart(8)} ${"Delta%".padStart(8)} ${"99% CI".padStart(17)} ${"Floor%".padStart(7)} ${"Verdict".padStart(16)}`
    );

    for (const [id, row] of acc.entries()) {
      const caseA = {
        regime: row.item.regime,
        samples: { forks, perFork: row.rawA[0]?.length ?? 0, unit: "ms", rawByFork: row.rawA },
        timing: summarizeSamples(row.rawA.flat()),
        ...(row.allocA ? { alloc: row.allocA } : {}),
        checksum: row.checksumA
      };
      const caseB = {
        regime: row.item.regime,
        samples: { forks, perFork: row.rawB[0]?.length ?? 0, unit: "ms", rawByFork: row.rawB },
        timing: summarizeSamples(row.rawB.flat()),
        ...(row.allocB ? { alloc: row.allocB } : {}),
        checksum: row.checksumB
      };
      const cmp = compareCaseMetrics(caseA, caseB, { mode: "compare" });
      comparisons[id] = { base: caseA, head: caseB, comparison: cmp };
      if (cmp.verdict === "regression") regressions += 1;
      if (cmp.verdict === "invalid-checksum") invalidChecksums += 1;

      const ciText = cmp.bootstrap ? `[${cmp.bootstrap.ciLow.toFixed(3)},${cmp.bootstrap.ciHigh.toFixed(3)}]` : "n/a";
      console.log(
        `${id.padEnd(36)} ${cmp.medianA.toFixed(3).padStart(8)} ${cmp.medianB.toFixed(3).padStart(8)} ${`${cmp.pctDelta >= 0 ? "+" : ""}${cmp.pctDelta.toFixed(1)}%`.padStart(8)} ${ciText.padStart(17)} ${`${cmp.practicalFloorPct.toFixed(1)}%`.padStart(7)} ${cmp.verdict.padStart(16)}`
      );
      if (cmp.checksumMismatch) {
        console.error(`CHECKSUM MISMATCH ${id}: A=${caseA.checksum} vs B=${caseB.checksum}`);
      }
    }

    const outPath = opts.out ?? join(REPO_ROOT, ".bench-results", "compare-latest.json");
    mkdirSync(join(outPath, ".."), { recursive: true });
    writeFileSync(
      outPath,
      JSON.stringify({ ref, baseSha: worktree.sha, baseMode, headMode, forks, comparisons }, null, 2),
      "utf8"
    );

    if (invalidChecksums > 0) {
      console.error(`\nFAILED: ${invalidChecksums} case(s) had mismatched output checksums between base and head.`);
      process.exitCode = 1;
    }
    if (regressions > 0) {
      console.error(`\nFAILED: ${regressions} regression(s) exceeded both 99% CI and practical effect floor.`);
      process.exitCode = 1;
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    worktree.cleanup();
    try {
      rmSync(tmpFxDir, { recursive: true, force: true });
    } catch {}
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.worker) {
    await runWorkerMain(opts);
    return;
  }

  if (opts.compare) {
    await runCompareMode(opts);
    return;
  }

  const report = await runSingleSuiteReport(opts);

  if (opts.ciUpdate) {
    const budgetPath = join(REPO_ROOT, "tools", "bench", "ci-budgets.json");
    const budgets = buildCiBudgets(report, { headroomPct: 10 });
    saveCiBudgets(budgetPath, budgets);
    console.log(
      `Updated ${budgetPath} (${Object.keys(budgets.cases).length} budgeted cases, Node ${budgets.nodeMajor} / V8 ${budgets.v8Major}).`
    );
    return;
  }

  if (opts.ci) {
    const budgetPath = join(REPO_ROOT, "tools", "bench", "ci-budgets.json");
    const budgets = loadCiBudgets(budgetPath);
    const gate = evaluateCiGate(report, budgets, report.env);
    console.log(formatSummaryTable(report));
    for (const adv of gate.advisories) console.warn(`ADVISORY: ${adv}`);
    for (const fail of gate.failures) console.error(`CI GATE FAIL: ${fail}`);
    if (!gate.ok) {
      process.exitCode = 1;
    } else {
      console.log(`CI Node gate passed (${gate.checksPassed} checks verified).`);
    }
    return;
  }

  if (opts.baseline) {
    const baseReport = JSON.parse(readFileSync(opts.baseline, "utf8"));
    const envCheck = checkEnvCompatibility(baseReport.env, report.env, { mode: "baseline", force: opts.force });
    for (const w of envCheck.warnings) console.warn(`WARNING: ${w}`);
    if (!envCheck.ok) {
      console.error(envCheck.reason);
      process.exitCode = 1;
      return;
    }
    let regressions = 0;
    let invalidChecksums = 0;
    for (const [id, headCase] of Object.entries(report.cases)) {
      const baseCase = baseReport.cases?.[id];
      if (!baseCase) continue;
      const cmp = compareCaseMetrics(baseCase, headCase, { mode: "baseline" });
      if (cmp.verdict === "invalid-checksum") {
        invalidChecksums += 1;
        console.error(`BASELINE CHECKSUM MISMATCH ${id}: base=${baseCase.checksum} vs head=${headCase.checksum}`);
      } else if (cmp.verdict === "regression") {
        regressions += 1;
        console.error(`BASELINE REGRESSION ${id}: +${cmp.pctDelta.toFixed(1)}% (${cmp.absDelta.toFixed(3)} ms)`);
      }
    }
    if (regressions > 0 || invalidChecksums > 0) process.exitCode = 1;
  }

  const outPath = opts.out ?? join(REPO_ROOT, ".bench-results", opts.quick ? "quick.json" : "latest.json");
  mkdirSync(join(outPath, ".."), { recursive: true });
  writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");

  if (opts.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  } else {
    console.log(formatSummaryTable(report));
    if (report.breakdowns) {
      for (const [id, bd] of Object.entries(report.breakdowns)) {
        console.log(
          `\nBreakdown ${id}: nonIdleSamples=${bd.nonIdleSamples}, totalSamples=${bd.totalSamples}, effectiveIntervalUs=${bd.effectiveIntervalUs.toFixed(1)}us`
        );
        for (const step of bd.steps.filter(s => s.samples > 0)) {
          console.log(
            `  ${step.name.padEnd(24)} ${String(step.samples).padStart(6)} (${step.pctOfNonIdle.toFixed(1)}%)`
          );
        }
      }
    }
    console.log(`\nWrote ${outPath}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(THIS_FILE)) {
  main().catch(err => {
    console.error(err?.stack ?? err);
    process.exit(1);
  });
}
