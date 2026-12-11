#!/usr/bin/env node
/** Track A Headless Node Benchmark Orchestrator & Isolated Worker Runner. */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import inspector from "node:inspector";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { constants as perfConstants, PerformanceObserver } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import v8 from "node:v8";

import { buildCiBudgets, CI_CASE_IDS, evaluateCiGate, loadCiBudgets, saveCiBudgets } from "./lib/ci.mjs";
import { createCompareWorktree } from "./lib/compare.mjs";
import { withEngineCallCounter } from "./lib/engine-counter-hook.mjs";
import { buildEnvelope, checkEnvCompatibility, compareCaseMetrics, summarizeSamples } from "./lib/stats.mjs";
import { installSheetShim } from "./sheet-shim.mjs";
import { attributeEngineBreakdown } from "./suites/engine.mjs";

const THIS_FILE = fileURLToPath(import.meta.url);
const REPO_ROOT = join(dirname(THIS_FILE), "..", "..");
const COUNTER_PRELOAD = fileURLToPath(new URL("./lib/register-engine-counter.mjs", import.meta.url));
const ALL_SUITES = ["engine", "data-models", "sheets-and-templates", "rolls", "cascades"];
const JS_OBJECT_SPACES = new Set("new_space old_space new_large_object_space large_object_space map_space".split(" "));
const WORKER_MARKER = "__SC2_WORKER_JSON__:";
const SUITE_LOADERS = {
  engine: ["./suites/engine.mjs", "getEngineCases"],
  "data-models": ["./suites/data-models.mjs", "getDataModelCases"],
  "sheets-and-templates": ["./suites/sheets.mjs", "getSheetCases"],
  rolls: ["./suites/rolls.mjs", "getRollCases"],
  cascades: ["./suites/cascades.mjs", "getCascadeCases"]
};

const loadFixtureJson = filePath => JSON.parse(readFileSync(filePath, "utf8"));
const rmSafe = dir => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
};
const jsObjectHeapBytes = () =>
  v8
    .getHeapSpaceStatistics()
    .filter(s => JS_OBJECT_SPACES.has(s.space_name))
    .reduce((sum, s) => sum + s.space_used_size, 0);
const flushEvents = async () => {
  await new Promise(r => setTimeout(r, 0));
  await new Promise(r => setTimeout(r, 0));
};
const writeJsonFile = (filePath, value, space = 2) => {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, JSON.stringify(value, null, space), "utf8");
};
const medianOf = arr => (arr.length ? [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)] : 0);
const elapsedMsSince = t0 => Number(process.hrtime.bigint() - t0) / 1e6;
const gcSettle = async () => {
  global.gc();
  global.gc();
  await flushEvents();
};

const BOOL_FLAGS =
  "quick breakdown profile json force compare ci ci-update no-alloc no-gc worker with-gc fake-foundry".split(" ");
const VAL_FLAGS = {
  "--case": "caseFilter",
  "--out": "out",
  "--baseline": "baseline",
  "--ref": "ref",
  "--target-root": "targetRoot",
  "--fixtures-file": "fixturesFile",
  "--worker-mode": "workerMode",
  "--profile-out": "profileOut"
};
const toCamel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());

export function parseArgs(argv) {
  const opts = {
    suites: ALL_SUITES,
    caseFilter: null,
    forks: null,
    out: null,
    baseline: null,
    ref: "main",
    targetRoot: REPO_ROOT,
    fixturesFile: null,
    workerMode: "warm",
    profileOut: null,
    ...Object.fromEntries(BOOL_FLAGS.map(f => [toCamel(f), false]))
  };
  const boolMap = Object.fromEntries(BOOL_FLAGS.map(f => [`--${f}`, toCamel(f)]));
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (boolMap[a]) {
      opts[boolMap[a]] = true;
      continue;
    }
    const eq = a.indexOf("=");
    const flag = eq >= 0 ? a.slice(0, eq) : a;
    const v = () => (eq >= 0 ? a.slice(eq + 1) : argv[++i]);
    if (flag === "--suite" || flag === "--suites") {
      const list = v()
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
      const unknown = list.filter(s => !ALL_SUITES.includes(s));
      if (unknown.length > 0)
        throw new Error(`Unknown benchmark suite(s): ${unknown.join(", ")} (expected: ${ALL_SUITES.join(", ")})`);
      if (list.length === 0) throw new Error("--suite requires at least one suite name.");
      opts.suites = list;
    } else if (flag === "--forks") {
      const raw = v();
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1)
        throw new Error(`Invalid --forks value '${raw}': expected a positive integer.`);
      opts.forks = n;
    } else if (VAL_FLAGS[flag]) opts[VAL_FLAGS[flag]] = v();
  }
  return opts;
}

function gitMetadata(cwd) {
  try {
    const gitSha = execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd, encoding: "utf8" }).trim();
    const dirty = execFileSync("git", ["status", "--porcelain"], { cwd, encoding: "utf8" }).trim().length > 0;
    return { gitSha, dirty };
  } catch {
    return { gitSha: null, dirty: false };
  }
}

async function loadSuiteCases(suites, ctx, { tolerateMissing = false } = {}) {
  const cases = [];
  for (const name of suites) {
    const loader = SUITE_LOADERS[name];
    if (!loader) continue;
    try {
      const mod = await import(loader[0]);
      cases.push(...(await mod[loader[1]](ctx)));
    } catch (err) {
      if (!tolerateMissing) throw err;
      console.warn(`WARNING: Skipping suite '${name}' on ${ctx.targetRoot}: ${err.message}`);
    }
  }
  return cases;
}

const execCaseOp = (benchCase, input) => (benchCase.async ? benchCase.run(input) : benchCase.run(input));
const caseCounters = (benchCase, res, fallback = null) =>
  typeof benchCase.counters === "function" ? benchCase.counters(res) : fallback;
const recordMeta = (benchCase, res, meta) => {
  if (!meta) return;
  meta.checksum ??= benchCase.checksum(res);
  if (meta.counters === null) meta.counters = caseCounters(benchCase, res);
};

async function runBatch(benchCase, pool, count, sink, meta = null) {
  if (benchCase.async) {
    for (let i = 0; i < count; i++) {
      const res = await benchCase.run(pool[i]);
      sink = (sink + benchCase.fingerprint(res)) | 0;
      recordMeta(benchCase, res, meta);
    }
    return sink;
  }
  for (let i = 0; i < count; i++) {
    const res = benchCase.run(pool[i]);
    sink = (sink + benchCase.fingerprint(res)) | 0;
    recordMeta(benchCase, res, meta);
  }
  return sink;
}

async function runWarmup(
  benchCase,
  { minIters = 50, minMs = 300, maxMs = 2000, skip = false, stopOnCascade = false, slowFloorIters = 0 } = {}
) {
  let sink = 0;
  const meta = { checksum: null, counters: null };
  const times = [];
  const start = process.hrtime.bigint();
  while (!skip) {
    const pool = await benchCase.preparePool(1);
    const t0 = process.hrtime.bigint();
    const res = await execCaseOp(benchCase, pool[0]);
    times.push(elapsedMsSince(t0));
    sink = (sink + benchCase.fingerprint(res)) | 0;
    if (times.length === 1) recordMeta(benchCase, res, meta);
    if (stopOnCascade && benchCase.regime === "cascade") break;
    const elapsedMs = elapsedMsSince(start);
    if (
      (times.length >= minIters && elapsedMs >= minMs) ||
      (slowFloorIters > 0 && times.length >= slowFloorIters && elapsedMs >= 1000) ||
      elapsedMs >= maxMs
    )
      break;
  }
  return { sink, ...meta, lastOpMs: times.at(-1) ?? 1, medianMs: times.length ? medianOf(times) : 1 };
}

async function runWarmWorker(benchCase, opts) {
  await benchCase.prepareOnce?.();
  const isCascade = benchCase.regime === "cascade";
  const fastMode = opts.quick || opts.ci || opts.ciUpdate;
  const warm = await runWarmup(benchCase, {
    skip: isCascade && fastMode,
    minIters: isCascade ? 1 : opts.quick ? 15 : 50,
    minMs: isCascade ? 0 : opts.quick ? 100 : 300,
    maxMs: opts.quick ? 500 : 2000
  });
  let { sink, checksum, counters } = warm;
  let [batchSize, singleOpMs] = [1, 0];
  if (!isCascade) {
    while (batchSize < 512) {
      const pool = await benchCase.preparePool(batchSize);
      const t0 = process.hrtime.bigint();
      sink = await runBatch(benchCase, pool, batchSize, sink);
      const durMs = elapsedMsSince(t0);
      singleOpMs = durMs / batchSize;
      if (durMs >= 5) break;
      batchSize *= 2;
    }
  }
  const pickForks = (fast, ms) => (fast ? (ms > 100 ? 3 : ms > 20 ? 5 : 10) : ms > 100 ? 6 : ms > 15 ? 15 : 40);
  const perFork = isCascade ? (fastMode ? 1 : 3) : pickForks(fastMode, singleOpMs);
  const samples = [];
  const meta = { checksum, counters };
  for (let b = 0; b < perFork; b++) {
    const pool = await benchCase.preparePool(batchSize);
    const t0 = process.hrtime.bigint();
    sink = await runBatch(benchCase, pool, batchSize, sink, meta);
    samples.push(elapsedMsSince(t0) / batchSize);
  }
  return { batchSize, samples, sink, ...meta, bounds: benchCase.bounds ?? null };
}

async function runColdWorker(benchCase) {
  const t0 = process.hrtime.bigint();
  const res = await execCaseOp(benchCase, undefined);
  return {
    batchSize: 1,
    samples: [elapsedMsSince(t0)],
    sink: benchCase.fingerprint(res) | 0,
    checksum: benchCase.checksum(res),
    counters: caseCounters(benchCase, res),
    bounds: benchCase.bounds ?? null
  };
}

async function runCountersWorker(benchCase) {
  await benchCase.prepareOnce?.();
  if (benchCase.regime === "cold") {
    const res = await execCaseOp(benchCase, undefined);
    return {
      counters: caseCounters(benchCase, res, {}),
      checksum: benchCase.checksum(res),
      bounds: benchCase.bounds ?? null
    };
  }
  const input = (await benchCase.preparePool(1))[0];
  if (benchCase.suite === "engine") {
    const { result, counters } = withEngineCallCounter(() => benchCase.run(input));
    return { counters, checksum: benchCase.checksum(result), bounds: benchCase.bounds ?? null };
  }
  const res = await execCaseOp(benchCase, input);
  return {
    counters: caseCounters(benchCase, res, {}),
    checksum: benchCase.checksum(res),
    bounds: benchCase.bounds ?? null
  };
}

const inspectorPost = (session, method, params = {}) =>
  new Promise((resolve, reject) => session.post(method, params, (err, res) => (err ? reject(err) : resolve(res))));

async function withInspector(domain, fn) {
  const session = new inspector.Session();
  session.connect();
  try {
    await inspectorPost(session, `${domain}.enable`);
    return await fn((method, params = {}) => inspectorPost(session, method, params));
  } finally {
    session.disconnect();
  }
}

const sumHeapProfileBytes = node =>
  node ? (node.selfSize ?? 0) + (node.children ?? []).reduce((s, c) => s + sumHeapProfileBytes(c), 0) : 0;

async function measureTotalAllocWithProfiler(benchCase, rounds = 3) {
  return withInspector("HeapProfiler", async post => {
    const samples = [];
    let sink = 0;
    for (let r = 0; r < rounds; r++) {
      const pool = await benchCase.preparePool(1);
      await gcSettle();
      await post("HeapProfiler.startSampling", {
        samplingInterval: 16384,
        includeObjectsCollectedByMinorGC: true,
        includeObjectsCollectedByMajorGC: true
      });
      const res = await execCaseOp(benchCase, pool[0]);
      sink = (sink + benchCase.fingerprint(res)) | 0;
      const { profile } = await post("HeapProfiler.stopSampling");
      samples.push(sumHeapProfileBytes(profile?.head) / 1024);
    }
    return { kbPerOp: medianOf(samples), sink };
  });
}

export async function runAllocWorker(benchCase, opts = {}) {
  if (typeof global.gc !== "function") throw new Error("Allocation worker requires --expose-gc.");
  await benchCase.prepareOnce?.();
  const { medianMs: medianWarmMs } = await runWarmup(benchCase, {
    minIters: 40,
    minMs: 200,
    maxMs: 6000,
    stopOnCascade: true,
    slowFloorIters: 8
  });
  jsObjectHeapBytes();

  const gcEvents = [];
  let recordingGc = false;
  const observer = new PerformanceObserver(list => {
    if (!recordingGc) return;
    for (const e of list.getEntries()) gcEvents.push({ kind: e.detail?.kind ?? 0, duration: e.duration });
  });
  observer.observe({ entryTypes: ["gc"] });

  try {
    let k =
      benchCase.regime === "cascade" ? 1 : medianWarmMs > 40 ? 1 : medianWarmMs > 10 ? 2 : benchCase.async ? 8 : 16;
    const rounds = benchCase.regime === "cascade" ? 1 : 3;
    const kbSamples = [];
    let sink = 0;
    let overflowed = false;

    for (let r = 0; r < rounds && !overflowed; r++) {
      while (k >= 1) {
        await gcSettle();
        const eBefore = jsObjectHeapBytes();
        for (let i = 0; i < k; i++) sink = (sink + i) | 0;
        const emptyDelta = Math.max(0, jsObjectHeapBytes() - eBefore);

        // Pre-clone pools before GC so structuredClone stays outside the measurement window.
        const pool = await benchCase.preparePool(k);
        await gcSettle();
        gcEvents.length = 0;
        recordingGc = true;
        const before = jsObjectHeapBytes();
        sink = await runBatch(benchCase, pool, k, sink);
        const after = jsObjectHeapBytes();
        await flushEvents();
        recordingGc = false;

        if (gcEvents.length === 0) {
          kbSamples.push(Math.max(0, after - before - emptyDelta) / 1024 / k);
          break;
        }
        if (k === 1) {
          overflowed = true;
          kbSamples.push(Math.max(0, after - before - emptyDelta) / 1024);
          break;
        }
        k = Math.max(1, Math.floor(k / 2));
      }
    }

    let kbPerOp = null;
    let method = "heap-space-0gc";
    if (overflowed) {
      try {
        const profiled = await measureTotalAllocWithProfiler(benchCase, rounds);
        kbPerOp = profiled.kbPerOp;
        sink = (sink + profiled.sink) | 0;
        method = "heap-profiler-total";
      } catch {
        kbPerOp = null;
        method = "unavailable-gc-overflow";
      }
    } else kbPerOp = medianOf(kbSamples);

    let [gcMinorPer1k, gcMajorPer1k, gcMsPer1k] = [null, null, null];
    if (opts.withGc && benchCase.regime !== "cascade") {
      const segSize = benchCase.async ? 10 : 50;
      let [totalOpMs, totalOps, minorCount, majorCount, totalGcMs] = [0, 0, 0, 0, 0];
      while (totalOpMs < 2000) {
        const pool = await benchCase.preparePool(segSize);
        await flushEvents();
        gcEvents.length = 0;
        recordingGc = true;
        const t0 = process.hrtime.bigint();
        sink = await runBatch(benchCase, pool, segSize, sink);
        totalOpMs += elapsedMsSince(t0);
        await flushEvents();
        recordingGc = false;
        totalOps += segSize;
        for (const ev of gcEvents) {
          totalGcMs += ev.duration;
          if (
            ev.kind === perfConstants.NODE_PERFORMANCE_GC_MINOR ||
            ev.kind === perfConstants.NODE_PERFORMANCE_GC_MINOR_MARK_SWEEP
          )
            minorCount += 1;
          else if (ev.kind === perfConstants.NODE_PERFORMANCE_GC_MAJOR) majorCount += 1;
        }
      }
      gcMinorPer1k = totalOps > 0 ? (minorCount / totalOps) * 1000 : 0;
      gcMajorPer1k = totalOps > 0 ? (majorCount / totalOps) * 1000 : 0;
      gcMsPer1k = totalOps > 0 ? (totalGcMs / totalOps) * 1000 : 0;
    }
    return { alloc: { kbPerOp, method, gcMinorPer1k, gcMajorPer1k, gcMsPer1k }, sink };
  } finally {
    observer.disconnect();
  }
}

async function runBreakdownWorker(benchCase) {
  await benchCase.prepareOnce?.();
  const warm = await runWarmup(benchCase, { minIters: 50, minMs: 300, maxMs: 2000 });
  let sink = warm.sink;
  const segPoolSize = Math.max(1, Math.min(300, Math.round(450 / Math.max(warm.lastOpMs, 0.5))));
  return withInspector("Profiler", async post => {
    await post("Profiler.setSamplingInterval", { interval: 100 });
    const stepTotals = new Map();
    let [totalSamples, nonIdleSamples, otherNonIdleSamples, totalDurationMs] = [0, 0, 0, 0];
    const wallStart = process.hrtime.bigint();
    while (nonIdleSamples < 10000 && elapsedMsSince(wallStart) < 5000) {
      const pool = await benchCase.preparePool(segPoolSize);
      await post("Profiler.start");
      sink = await runBatch(benchCase, pool, segPoolSize, sink);
      const { profile } = await post("Profiler.stop");
      const attr = attributeEngineBreakdown(profile);
      totalSamples += attr.totalSamples;
      nonIdleSamples += attr.nonIdleSamples;
      otherNonIdleSamples += attr.otherNonIdleSamples;
      totalDurationMs += attr.durationMs;
      for (const s of attr.steps) stepTotals.set(s.name, (stepTotals.get(s.name) ?? 0) + s.samples);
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
  });
}

async function runProfileWorker(benchCase, opts) {
  await benchCase.prepareOnce?.();
  let { sink } = await runWarmup(benchCase, { minIters: 50, minMs: 300, maxMs: 1500 });
  const count = benchCase.regime === "cascade" ? 1 : 60;
  const pool = await benchCase.preparePool(count);
  return withInspector("Profiler", async post => {
    await post("Profiler.setSamplingInterval", { interval: 100 });
    await post("Profiler.start");
    sink = await runBatch(benchCase, pool, count, sink);
    const { profile } = await post("Profiler.stop");
    if (opts.profileOut) writeJsonFile(opts.profileOut, profile, 0);
    return { profileOut: opts.profileOut, samples: profile?.samples?.length ?? 0, sink };
  });
}

const WORKERS = {
  cold: runColdWorker,
  counters: runCountersWorker,
  alloc: runAllocWorker,
  breakdown: runBreakdownWorker,
  profile: runProfileWorker,
  warm: runWarmWorker
};

async function runWorkerMain(opts) {
  const isCounterMode = opts.workerMode === "counters" || opts.suites.includes("cascades");
  const shim = await installSheetShim({
    targetRoot: opts.targetRoot,
    ...(opts.fakeFoundry ? { foundryAppPath: null } : {})
  });
  const fixtures = loadFixtureJson(opts.fixturesFile);
  const cases = await loadSuiteCases(opts.suites, { fixtures, targetRoot: opts.targetRoot, shim, isCounterMode });
  const target = cases.find(c => c.id === opts.caseFilter);
  if (!target) throw new Error(`Worker could not find case '${opts.caseFilter}' in targetRoot=${opts.targetRoot}`);
  const payload = await (WORKERS[opts.workerMode] ?? runWarmWorker)(target, opts);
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
  fakeFoundry = false,
  profileOut = null
}) {
  return new Promise((resolve, reject) => {
    const args = [];
    if (workerMode === "alloc") args.push("--expose-gc", "--max-semi-space-size=64");
    if (workerMode === "counters" || suite === "cascades") args.push("--import", pathToFileURL(COUNTER_PRELOAD).href);
    args.push(
      THIS_FILE,
      "--worker",
      `--worker-mode=${workerMode}`,
      `--suite=${suite}`,
      `--case=${caseId}`,
      `--target-root=${targetRoot}`,
      `--fixtures-file=${fixturesFile}`
    );
    if (quick) args.push("--quick");
    if (withGc) args.push("--with-gc");
    if (fakeFoundry) args.push("--fake-foundry");
    if (profileOut) args.push(`--profile-out=${profileOut}`);
    const child = spawn(process.execPath, args, {
      cwd: targetRoot,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"]
    });
    let [stdout, stderr] = ["", ""];
    child.stdout.on("data", c => (stdout += c));
    child.stderr.on("data", c => (stderr += c));
    child.on("error", reject);
    child.on("close", code => {
      if (code !== 0)
        return reject(new Error(`Worker (${workerMode} ${caseId}) exited ${code}: ${stderr.trim() || stdout.trim()}`));
      const line = stdout
        .split(/\r?\n/)
        .reverse()
        .find(l => l.startsWith(WORKER_MARKER));
      if (!line)
        return reject(new Error(`Worker (${workerMode} ${caseId}) produced no marker output.\n${stdout}\n${stderr}`));
      try {
        resolve(JSON.parse(line.slice(WORKER_MARKER.length)));
      } catch (err) {
        reject(new Error(`Invalid worker JSON for ${caseId}: ${err.message}`));
      }
    });
  });
}

const runCaseWorker = (targetRoot, fixturesFile, item, workerMode, extra = {}) =>
  spawnWorker({ targetRoot, fixturesFile, suite: item.suite, caseId: item.id, workerMode, ...extra });

const buildCaseRecord = (
  regime,
  rawByFork,
  batchSize,
  { alloc = null, counters = null, bounds = null, meta = null, checksum = null } = {}
) => ({
  regime,
  samples: { forks: rawByFork.length, perFork: rawByFork[0]?.length ?? 0, batchSize, unit: "ms", rawByFork },
  timing: summarizeSamples(rawByFork.flat()),
  ...(alloc ? { alloc } : {}),
  ...(counters ? { counters } : {}),
  ...(bounds ? { bounds } : {}),
  ...(meta ? { meta } : {}),
  checksum
});

async function createTempFixtures(prefix) {
  const tmpDir = mkdtempSync(join(os.tmpdir(), `${prefix}-`));
  const fixturesFile = join(tmpDir, "fixtures.json");
  const { buildFixtureBundle, writeFixtureBundle } = await import("./fixtures.mjs");
  writeFixtureBundle(fixturesFile, buildFixtureBundle());
  return { fixturesFile, cleanup: () => rmSafe(tmpDir) };
}

async function discoverCasesForRun(opts, fixturesFile, { tolerateMissing = false } = {}) {
  const shim = await installSheetShim({
    targetRoot: opts.targetRoot,
    ...(opts.fakeFoundry || opts.ci || opts.ciUpdate ? { foundryAppPath: null } : {})
  });
  const fixtures = loadFixtureJson(fixturesFile);
  let cases = await loadSuiteCases(
    opts.suites,
    { fixtures, targetRoot: opts.targetRoot, shim, isCounterMode: false },
    { tolerateMissing }
  );
  if (opts.ci || opts.ciUpdate) cases = cases.filter(c => CI_CASE_IDS.has(c.id));
  if (opts.caseFilter) cases = cases.filter(c => c.id.includes(opts.caseFilter));
  return {
    foundryMode: shim.foundryMode,
    catalog: cases.map(({ id, suite, regime, meta = null, bounds = null }) => ({ id, suite, regime, meta, bounds }))
  };
}

const padRow = cols => cols.map(([v, w, right]) => String(v)[right ? "padStart" : "padEnd"](w)).join(" ");

function formatSummaryTable(report) {
  const lines = [
    `Spycraft Track A Benchmark (schemaVersion=${report.schemaVersion}, node=${report.env.node}, v8=${report.env.v8}, foundryMode=${report.env.foundryMode})`,
    `${padRow([
      ["Case", 36],
      ["Regime", 8],
      ["Med (ms)", 9, 1],
      ["IQR", 8, 1],
      ["MAD%", 7, 1],
      ["Max", 9, 1],
      ["KB/op", 9, 1]
    ])} Counters`
  ];
  for (const [id, c] of Object.entries(report.cases)) {
    const kb = Number.isFinite(c.alloc?.kbPerOp) ? c.alloc.kbPerOp.toFixed(1) : "-";
    const cnt = c.counters ? JSON.stringify(c.counters) : "";
    lines.push(
      `${padRow([
        [id, 36],
        [c.regime, 8],
        [c.timing.median.toFixed(3), 9, 1],
        [c.timing.iqr.toFixed(3), 8, 1],
        [`${c.timing.madPct.toFixed(1)}%`, 7, 1],
        [c.timing.max.toFixed(3), 9, 1],
        [kb, 9, 1]
      ])} ${cnt}`
    );
  }
  return lines.join("\n");
}

async function runSingleSuiteReport(opts) {
  const fx = opts.fixturesFile
    ? { fixturesFile: opts.fixturesFile, cleanup: () => {} }
    : await createTempFixtures("sc2-bench-fx");
  try {
    const { foundryMode, catalog } = await discoverCasesForRun(opts, fx.fixturesFile);
    const isQuick = opts.quick || opts.ci || opts.ciUpdate;
    const fakeFoundry = opts.fakeFoundry || opts.ci || opts.ciUpdate;
    const forks = opts.forks ?? (isQuick ? 1 : 5);
    const [casesOut, breakdowns] = [{}, {}];

    for (const item of catalog) {
      const mode = item.regime === "cold" ? "cold" : "warm";
      const rawByFork = [];
      let [batchSize, checksum, counters] = [1, null, null];
      for (let f = 0; f < forks; f++) {
        const res = await runCaseWorker(opts.targetRoot, fx.fixturesFile, item, mode, { quick: isQuick, fakeFoundry });
        batchSize = res.batchSize;
        rawByFork.push(res.samples);
        checksum ??= res.checksum;
        if (res.counters) counters = res.counters;
      }
      if (item.suite === "engine") {
        const cntRes = await runCaseWorker(opts.targetRoot, fx.fixturesFile, item, "counters", { fakeFoundry });
        counters = cntRes.counters;
        checksum ??= cntRes.checksum;
      }
      // CI validates cascades strictly via deterministic bounds; measure cascade allocations on full/quick/compare runs.
      const measureAlloc =
        !opts.noAlloc && (item.regime === "warm" || (!opts.ci && !opts.ciUpdate && item.regime === "cascade"));
      const alloc = measureAlloc
        ? (
            await runCaseWorker(opts.targetRoot, fx.fixturesFile, item, "alloc", {
              withGc: !opts.noGc && !isQuick,
              fakeFoundry
            })
          ).alloc
        : null;
      if (opts.breakdown && item.suite === "engine") {
        breakdowns[item.id] = (
          await runCaseWorker(opts.targetRoot, fx.fixturesFile, item, "breakdown", { fakeFoundry })
        ).breakdown;
      }
      if (opts.profile && item.regime !== "cold") {
        const profileOut = join(
          opts.targetRoot,
          ".bench-results",
          "profiles",
          `${item.id.replace(/[^A-Za-z0-9_-]/g, "_")}.cpuprofile`
        );
        await runCaseWorker(opts.targetRoot, fx.fixturesFile, item, "profile", { profileOut, fakeFoundry });
      }
      casesOut[item.id] = buildCaseRecord(item.regime, rawByFork, batchSize, {
        alloc,
        counters,
        bounds: item.bounds,
        meta: item.meta,
        checksum
      });
    }
    const { gitSha, dirty } = gitMetadata(opts.targetRoot);
    const report = buildEnvelope({ env: { foundryMode, gitSha, dirty }, cases: casesOut });
    if (Object.keys(breakdowns).length > 0) report.breakdowns = breakdowns;
    return report;
  } finally {
    fx.cleanup();
  }
}

async function runCompareMode(opts) {
  const ref = opts.ref || "main";
  const forks = opts.forks ?? (opts.quick ? 1 : 5);
  const fx = await createTempFixtures("sc2-bench-cmp-fx");
  let worktree = null;
  const onSignal = () => {
    worktree?.cleanup();
    fx.cleanup();
    process.exit(130);
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    worktree = createCompareWorktree(REPO_ROOT, ref);
    for (const w of worktree.warnings) console.warn(`WARNING: ${w}`);
    const { foundryMode: headMode, catalog: headCatalog } = await discoverCasesForRun(opts, fx.fixturesFile);
    const { foundryMode: baseMode, catalog: baseCatalog } = await discoverCasesForRun(
      { ...opts, targetRoot: worktree.worktreeDir },
      fx.fixturesFile,
      { tolerateMissing: true }
    );
    const baseIds = new Set(baseCatalog.map(c => c.id));
    const shared = headCatalog.filter(c => baseIds.has(c.id));
    const acc = new Map(
      shared.map(item => [
        item.id,
        { item, rawA: [], rawB: [], batchA: 1, batchB: 1, allocA: null, allocB: null, checksumA: null, checksumB: null }
      ])
    );
    const workerOpts = { quick: opts.quick, fakeFoundry: opts.fakeFoundry };

    for (let f = 0; f < forks; f++) {
      for (const item of shared) {
        const row = acc.get(item.id);
        const mode = item.regime === "cold" ? "cold" : "warm";
        const [resA, resB] =
          f % 2 === 1
            ? ((b, a) => [a, b])(
                await runCaseWorker(REPO_ROOT, fx.fixturesFile, item, mode, workerOpts),
                await runCaseWorker(worktree.worktreeDir, fx.fixturesFile, item, mode, workerOpts)
              )
            : [
                await runCaseWorker(worktree.worktreeDir, fx.fixturesFile, item, mode, workerOpts),
                await runCaseWorker(REPO_ROOT, fx.fixturesFile, item, mode, workerOpts)
              ];
        row.batchA = resA.batchSize ?? row.batchA;
        row.batchB = resB.batchSize ?? row.batchB;
        row.rawA.push(resA.samples);
        row.rawB.push(resB.samples);
        row.checksumA ??= resA.checksum;
        row.checksumB ??= resB.checksum;
      }
    }
    if (!opts.noAlloc) {
      for (const item of shared) {
        if (item.regime !== "warm" && item.regime !== "cascade") continue;
        const row = acc.get(item.id);
        row.allocA = (
          await runCaseWorker(worktree.worktreeDir, fx.fixturesFile, item, "alloc", { fakeFoundry: opts.fakeFoundry })
        ).alloc;
        row.allocB = (
          await runCaseWorker(REPO_ROOT, fx.fixturesFile, item, "alloc", { fakeFoundry: opts.fakeFoundry })
        ).alloc;
      }
    }

    const comparisons = {};
    let [regressions, invalidChecksums] = [0, 0];
    console.log(`\nInterleaved A/B Compare: A=${ref}@${worktree.sha.slice(0, 12)} vs B=HEAD (forks=${forks})`);
    console.log(
      padRow([
        ["Case", 36],
        ["A (ms)", 8, 1],
        ["B (ms)", 8, 1],
        ["Delta%", 8, 1],
        ["99% CI", 17, 1],
        ["Floor%", 7, 1],
        ["Verdict", 16, 1]
      ])
    );

    for (const [id, row] of acc.entries()) {
      const caseA = buildCaseRecord(row.item.regime, row.rawA, row.batchA, {
        alloc: row.allocA,
        checksum: row.checksumA
      });
      const caseB = buildCaseRecord(row.item.regime, row.rawB, row.batchB, {
        alloc: row.allocB,
        checksum: row.checksumB
      });
      const cmp = compareCaseMetrics(caseA, caseB, { mode: "compare" });
      comparisons[id] = { base: caseA, head: caseB, comparison: cmp };
      if (cmp.verdict === "regression") regressions += 1;
      if (cmp.verdict === "invalid-checksum") invalidChecksums += 1;
      const ciText = cmp.bootstrap ? `[${cmp.bootstrap.ciLow.toFixed(3)},${cmp.bootstrap.ciHigh.toFixed(3)}]` : "n/a";
      console.log(
        padRow([
          [id, 36],
          [cmp.medianA.toFixed(3), 8, 1],
          [cmp.medianB.toFixed(3), 8, 1],
          [`${cmp.pctDelta >= 0 ? "+" : ""}${cmp.pctDelta.toFixed(1)}%`, 8, 1],
          [ciText, 17, 1],
          [`${cmp.practicalFloorPct.toFixed(1)}%`, 7, 1],
          [cmp.verdict, 16, 1]
        ])
      );
      if (cmp.checksumMismatch) console.error(`CHECKSUM MISMATCH ${id}: A=${caseA.checksum} vs B=${caseB.checksum}`);
    }

    const outPath = opts.out ?? join(REPO_ROOT, ".bench-results", "compare-latest.json");
    writeJsonFile(outPath, { ref, baseSha: worktree.sha, baseMode, headMode, forks, comparisons });
    if (invalidChecksums > 0)
      console.error(`\nFAILED: ${invalidChecksums} case(s) had mismatched output checksums between base and head.`);
    if (regressions > 0)
      console.error(`\nFAILED: ${regressions} regression(s) exceeded both 99% CI and practical effect floor.`);
    if (invalidChecksums > 0 || regressions > 0) process.exitCode = 1;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    worktree?.cleanup();
    fx.cleanup();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.worker) return runWorkerMain(opts);
  if (opts.compare) return runCompareMode(opts);
  if (opts.ciUpdate && (opts.caseFilter || opts.noAlloc || ALL_SUITES.some(s => !opts.suites.includes(s)))) {
    throw new Error(
      "--ci-update requires unfiltered suites and allocations enabled (omit --case, partial --suite, and --no-alloc)."
    );
  }

  const report = await runSingleSuiteReport(opts);
  const ciBudgetPath = join(REPO_ROOT, "tools", "bench", "ci-budgets.json");
  if (opts.ciUpdate) {
    const budgets = buildCiBudgets(report, { headroomPct: 10, requiredCaseIds: CI_CASE_IDS });
    if (existsSync(ciBudgetPath)) {
      try {
        const existing = loadCiBudgets(ciBudgetPath);
        if (existing?.browser) budgets.browser = existing.browser;
      } catch (err) {
        console.warn(`Warning: failed to preserve browser CI budgets in ${ciBudgetPath}: ${err?.message ?? err}`);
      }
    }
    saveCiBudgets(ciBudgetPath, budgets);
    console.log(
      `Updated ${ciBudgetPath} (${Object.keys(budgets.cases).length} cases, Node ${budgets.nodeMajor} / V8 ${budgets.v8Major}).`
    );
    return;
  }
  if (opts.ci) {
    const gate = evaluateCiGate(report, loadCiBudgets(ciBudgetPath), report.env);
    console.log(formatSummaryTable(report));
    for (const adv of gate.advisories) console.warn(`ADVISORY: ${adv}`);
    for (const fail of gate.failures) console.error(`CI GATE FAIL: ${fail}`);
    if (!gate.ok) process.exitCode = 1;
    else console.log(`CI Node gate passed (${gate.checksPassed} checks verified).`);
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
    let fails = 0;
    for (const [id, headCase] of Object.entries(report.cases)) {
      const baseCase = baseReport.cases?.[id];
      if (!baseCase) continue;
      const cmp = compareCaseMetrics(baseCase, headCase, { mode: "baseline" });
      if (cmp.verdict === "invalid-checksum" || cmp.verdict === "regression") {
        fails += 1;
        console.error(
          `BASELINE ${cmp.verdict.toUpperCase()} ${id}: ${cmp.pctDelta.toFixed(1)}% (${cmp.absDelta.toFixed(3)} ms)`
        );
      }
    }
    if (fails > 0) process.exitCode = 1;
  }
  const outPath = opts.out ?? join(REPO_ROOT, ".bench-results", opts.quick ? "quick.json" : "latest.json");
  writeJsonFile(outPath, report);
  if (opts.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    return;
  }
  console.log(formatSummaryTable(report));
  for (const [id, bd] of Object.entries(report.breakdowns ?? {})) {
    console.log(
      `\nBreakdown ${id}: nonIdle=${bd.nonIdleSamples}/${bd.totalSamples}, interval=${bd.effectiveIntervalUs.toFixed(1)}us`
    );
    for (const s of bd.steps.filter(x => x.samples > 0))
      console.log(`  ${s.name.padEnd(24)} ${String(s.samples).padStart(6)} (${s.pctOfNonIdle.toFixed(1)}%)`);
  }
  console.log(`\nWrote ${outPath}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(THIS_FILE)) {
  main().catch(err => {
    console.error(err?.stack ?? err);
    process.exit(1);
  });
}
