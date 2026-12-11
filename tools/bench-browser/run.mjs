#!/usr/bin/env node
/**
 * Unified Track B Browser Benchmark CLI (`tools/bench-browser/run.mjs`).
 * Supports Mode B1 (Offline UI-Lab), Mode B2 (Automated Local Foundry v14),
 * and Real-GPU Canvas/Idle (`gpu`), using a shared schemaVersion: 1 JSON envelope.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { chromium } from "@playwright/test";

import { buildEnvelope, checkEnvCompatibility } from "../bench/lib/stats.mjs";
import { createB1Server } from "./b1-server.mjs";
import { assertSafeBenchDataDir, discoverFoundryAppPath, isSnapshotCurrent } from "./foundry-harness.mjs";
import { buildBrowserCiBudgets, evaluateBrowserCiGate, loadBrowserCiBudgets, saveBrowserCiBudgets } from "./lib/ci.mjs";
import { compareBrowserBaselineCase, formatBrowserSummaryTable, padRow, runBrowserCompare } from "./lib/compare.mjs";
import {
  CHROMIUM_LAUNCH_ARGS,
  createCdpSession,
  DEFAULT_VIEWPORT,
  installSc2BenchInPage,
  launchBenchChromium,
  validateCaseFilter
} from "./metrics.mjs";
import { seedBenchmarkWorld } from "./seed-world.mjs";
import { B1_SCENARIOS, prepareB1Fixtures, runB1Scenario } from "./suites/b1.mjs";
import { B2_CASE_IDS, runB2Suite } from "./suites/b2.mjs";
import { GPU_CASE_IDS, runGpuSuite } from "./suites/gpu.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");
const DEFAULT_CI_BUDGETS_PATH = resolve(REPO_ROOT, "tools", "bench", "ci-budgets.json");

const VALID_MODES = new Set(["b1", "b2", "gpu"]);
const VALID_BUNDLE_MODES = new Set(["dev", "bundle"]);

function parsePositiveInt(raw, flagName, { min = 0 } = {}) {
  if (raw === undefined || raw === "" || !/^-?\d+$/.test(String(raw))) {
    throw new Error(`Invalid value for ${flagName}: "${raw}". Expected an integer >= ${min}.`);
  }
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < min) {
    throw new Error(`Invalid value for ${flagName}: "${raw}". Expected an integer >= ${min}.`);
  }
  return n;
}

function parsePositiveFloat(raw, flagName, { min = 1 } = {}) {
  const n = Number(raw);
  if (raw === undefined || raw === "" || !Number.isFinite(n) || n < min) {
    throw new Error(`Invalid value for ${flagName}: "${raw}". Expected a number >= ${min}.`);
  }
  return n;
}

/** Parse and strictly validate Track B CLI flags. */
export function parseArgs(argv = process.argv.slice(2)) {
  const opts = {
    mode: "b1",
    cases: [],
    warmup: null,
    iters: null,
    itersExplicit: false,
    forks: 5,
    throttle: 1,
    trace: null,
    ci: false,
    ciUpdate: false,
    compare: null,
    baseline: null,
    force: false,
    json: false,
    out: null,
    headed: false,
    seed: false,
    bundle: null,
    latency: null,
    foundryApp: null,
    foundryData: null,
    foundryUrl: null,
    allowMutation: false,
    allowSoftwareWebGL: false,
    idleMs: 10000,
    budgetsPath: DEFAULT_CI_BUDGETS_PATH,
    help: false
  };

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--trace") opts.trace = true;
    else if (arg === "--no-trace") opts.trace = false;
    else if (arg === "--ci") opts.ci = true;
    else if (arg === "--ci-update") opts.ciUpdate = true;
    else if (arg === "--headed") opts.headed = true;
    else if (arg === "--seed") opts.seed = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--allow-software-webgl") opts.allowSoftwareWebGL = true;
    else if (arg === "--allow-mutation") opts.allowMutation = true;
    else if (arg.startsWith("--mode=")) opts.mode = arg.slice("--mode=".length);
    else if (arg.startsWith("--case=")) {
      const vals = arg
        .slice("--case=".length)
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
      if (!vals.length) throw new Error("--case requires a non-empty case ID.");
      opts.cases.push(...vals);
    } else if (arg.startsWith("--warmup=")) opts.warmup = parsePositiveInt(arg.slice(9), "--warmup", { min: 0 });
    else if (arg.startsWith("--iters=")) {
      opts.iters = parsePositiveInt(arg.slice(8), "--iters", { min: 1 });
      opts.itersExplicit = true;
    } else if (arg.startsWith("--forks=")) opts.forks = parsePositiveInt(arg.slice(8), "--forks", { min: 1 });
    else if (arg.startsWith("--throttle=")) opts.throttle = parsePositiveFloat(arg.slice(11), "--throttle", { min: 1 });
    else if (arg.startsWith("--compare=")) opts.compare = arg.slice(10) || null;
    else if (arg.startsWith("--baseline=")) opts.baseline = resolve(arg.slice(11));
    else if (arg.startsWith("--out=")) opts.out = resolve(arg.slice(6));
    else if (arg.startsWith("--budgets=")) opts.budgetsPath = resolve(arg.slice(10));
    else if (arg.startsWith("--bundle=")) {
      const val = arg.slice(9);
      if (!VALID_BUNDLE_MODES.has(val)) {
        throw new Error(`Invalid --bundle mode "${val}". Valid options: dev, bundle.`);
      }
      opts.bundle = val;
    } else if (arg.startsWith("--latency=")) {
      opts.latency = parsePositiveInt(arg.slice(10).replace(/ms$/i, ""), "--latency", { min: 0 });
    } else if (arg.startsWith("--idle-ms=")) {
      opts.idleMs = parsePositiveInt(arg.slice(10), "--idle-ms", { min: 100 });
    } else if (arg.startsWith("--foundry-app=")) opts.foundryApp = resolve(arg.slice(14));
    else if (arg.startsWith("--foundry-data=")) opts.foundryData = resolve(arg.slice(15));
    else if (arg.startsWith("--foundry-url=")) opts.foundryUrl = arg.slice(14);
    else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  if (!VALID_MODES.has(opts.mode)) {
    throw new Error(`Invalid --mode "${opts.mode}". Valid options: b1, b2, gpu.`);
  }
  if (opts.ciUpdate) opts.ci = true;
  if (opts.trace === null) opts.trace = opts.ci;
  if (opts.warmup === null) opts.warmup = opts.ci ? 1 : 3;
  if (opts.iters === null) opts.iters = opts.ci ? 1 : 15;
  if (opts.ci && opts.mode !== "b1") {
    throw new Error("--ci and --ci-update are only supported in Mode B1.");
  }
  if (opts.compare && opts.mode !== "b1") {
    throw new Error("--compare=<git-ref> is only supported in Mode B1.");
  }
  if (opts.mode === "gpu" && opts.throttle > 1) {
    throw new Error("--throttle is not supported in --mode=gpu.");
  }
  if (opts.mode === "gpu" && opts.foundryUrl) {
    throw new Error("--foundry-url is only supported in --mode=b2.");
  }
  if (opts.seed && opts.foundryUrl) {
    throw new Error("--seed cannot be combined with --foundry-url.");
  }
  return opts;
}

function readGitState(repoRoot) {
  try {
    const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
    const dirty = Boolean(execFileSync("git", ["status", "--porcelain"], { cwd: repoRoot, encoding: "utf8" }).trim());
    return { gitSha, dirty };
  } catch {
    return { gitSha: null, dirty: false };
  }
}

function writeOut(outPath, payload) {
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function printBaselineComparison(baselinePath, report, { force = false, json = false } = {}) {
  if (!existsSync(baselinePath)) throw new Error(`Baseline report not found: ${baselinePath}`);
  const base = JSON.parse(readFileSync(baselinePath, "utf8"));
  const compat = checkEnvCompatibility(base.env, report.env, { mode: "baseline", force });
  for (const w of compat.warnings) console.warn(`WARNING: ${w}`);
  if (!compat.ok) throw new Error(compat.reason);

  if (!json) {
    console.log(`\nBaseline Compare against ${baselinePath}`);
    console.log(
      padRow([
        ["Case", 32],
        ["Base (ms)", 10, 1],
        ["Curr (ms)", 10, 1],
        ["Delta%", 8, 1],
        ["Verdict", 16, 1]
      ])
    );
  }
  let failures = 0;
  for (const [id, currCase] of Object.entries(report.cases ?? {})) {
    const baseCase = base.cases?.[id];
    if (!baseCase) continue;
    const cmp = compareBrowserBaselineCase(baseCase, currCase);
    if (cmp.verdict === "regression" || cmp.verdict === "invalid-checksum") failures += 1;
    if (!json) {
      const deltaLabel = Number.isFinite(cmp.pctDelta)
        ? `${cmp.pctDelta >= 0 ? "+" : ""}${cmp.pctDelta.toFixed(1)}%`
        : `${cmp.absDelta >= 0 ? "+" : ""}${cmp.absDelta.toFixed(1)}ms`;
      console.log(
        padRow([
          [id, 32],
          [cmp.medianA.toFixed(2), 10, 1],
          [cmp.medianB.toFixed(2), 10, 1],
          [deltaLabel, 8, 1],
          [cmp.verdict, 16, 1]
        ])
      );
    }
  }
  return failures;
}

/** Execute Mode B1 for a target repository root (works for HEAD or compare worktrees). */
export async function executeB1ForRoot(
  targetRoot,
  {
    cases: caseFilter = [],
    warmup = 3,
    iters = 15,
    throttle = 1,
    trace = false,
    headed = false,
    foundryApp = null,
    allowAutoDiscover = true,
    onResource = null
  }
) {
  const knownIds = new Set(B1_SCENARIOS.map(s => s.id));
  for (const id of caseFilter) {
    if (!knownIds.has(id)) {
      throw new Error(`Unknown B1 case "${id}". Valid cases: ${[...knownIds].join(", ")}`);
    }
  }

  const scenarios = caseFilter.length ? B1_SCENARIOS.filter(s => caseFilter.includes(s.id)) : B1_SCENARIOS;
  const fixtures = await prepareB1Fixtures(targetRoot);
  const foundryPath = discoverFoundryAppPath(foundryApp, { allowAutoDiscover });
  const server = await createB1Server({
    repoRoot: targetRoot,
    harnessRoot: REPO_ROOT,
    foundryAppPath: foundryPath,
    fixtures
  });

  const browser = await launchBenchChromium(chromium, {
    headless: !headed,
    args: [...CHROMIUM_LAUNCH_ARGS]
  });

  const unregister = onResource?.(async () => {
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  });

  const git = readGitState(targetRoot);
  const browserVersion = browser.version();
  const reportCases = {};

  try {
    const context = await browser.newContext({
      viewport: DEFAULT_VIEWPORT,
      deviceScaleFactor: 1
    });
    const page = await context.newPage();
    await page.addInitScript(installSc2BenchInPage);
    await page.goto(server.url, { waitUntil: "load" });
    const cdp = await createCdpSession(page);

    for (const scenario of scenarios) {
      reportCases[scenario.id] = await runB1Scenario(page, cdp, scenario, {
        warmup,
        iters,
        trace,
        throttle
      });
    }

    await cdp.detach();
    await context.close();
  } finally {
    unregister?.();
    await browser.close().catch(() => {});
    await server.close().catch(() => {});
  }

  return buildEnvelope({
    env: {
      mode: "b1",
      chromium: browserVersion,
      foundryMode: "offline-ui-lab",
      foundryCss: server.hasFoundryCss,
      bundleMode: "dev",
      throttle,
      latencyMs: 0,
      gitSha: git.gitSha,
      dirty: git.dirty
    },
    cases: reportCases
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: node tools/bench-browser/run.mjs [options]",
        "  --mode=<b1|b2|gpu>       Benchmark mode (default: b1)",
        "  --case=<id>              Run specific scenario ID(s), repeatable or comma-separated",
        "  --warmup=<n>             Warmup iterations for B1 (default: 3, or 1 with --ci)",
        "  --iters=<n>              Measured iterations for B1 (default: 15, or 1 with --ci)",
        "  --throttle=<rate>        CDP CPU throttling rate >= 1 (default: 1)",
        "  --trace / --no-trace     Isolated 1-iter Chrome Trace pass (FSL table)",
        "  --ci                     Enforce Track B1 Chrome Trace FSL + DOM Nodes gate",
        "  --ci-update              Update tools/bench/ci-budgets.json browser budgets",
        "  --compare=<git-ref>      Interleaved A/B compare vs <git-ref> (Mode B1)",
        "  --baseline=<path>        Compare against saved JSON report",
        "  --forks=<n>              Fork clusters for --compare (default: 5)",
        "  --seed                   Force rebuild of .bench-foundry-data world snapshot",
        "  --bundle=<dev|bundle>    System staging mode in Mode B2",
        "  --latency=<ms>           HTTP RTT latency (ms) in B2 Scenario 1",
        "  --foundry-app=<path>     Foundry resources/app directory override (also FOUNDRY_APP_PATH)",
        "  --foundry-data=<path>    Isolated data directory override (default: .bench-foundry-data)",
        "  --foundry-url=<url>      Attach interactive B2 scenarios to an already-running Foundry (mutates live world)",
        "  --allow-mutation         Allow destructive B2 writes on non-seeded --foundry-url worlds",
        "  --idle-ms=<n>            Idle measurement window in gpu mode (default: 10000)",
        "  --allow-software-webgl   Allow gpu suite under SwiftShader/software WebGL",
        "  --headed                 Run browser headed",
        "  --json                   Emit schemaVersion: 1 JSON report on stdout",
        "  --out=<path>             Write JSON report to file"
      ].join("\n")
    );
    return;
  }

  let report;

  if (opts.mode === "b1") {
    if (opts.compare) {
      const closers = new Set();
      const cmp = await runBrowserCompare({
        repoRoot: REPO_ROOT,
        ref: opts.compare,
        forks: opts.forks,
        json: opts.json,
        onAbortCleanup: async () => {
          for (const close of [...closers]) await close().catch(() => {});
        },
        runCasesForRoot: root =>
          executeB1ForRoot(root, {
            cases: opts.cases,
            warmup: opts.warmup,
            iters: opts.iters,
            throttle: opts.throttle,
            trace: opts.trace,
            headed: opts.headed,
            foundryApp: opts.foundryApp,
            allowAutoDiscover: false,
            onResource: fn => {
              closers.add(fn);
              return () => closers.delete(fn);
            }
          }),
        onWriteReport: opts.out ? payload => writeOut(opts.out, payload) : null
      });
      if (opts.json) console.log(JSON.stringify(cmp, null, 2));
      if (cmp.invalidChecksums > 0 || cmp.regressions > 0) process.exitCode = 1;
      return;
    }

    report = await executeB1ForRoot(REPO_ROOT, {
      cases: opts.cases,
      warmup: opts.warmup,
      iters: opts.iters,
      throttle: opts.throttle,
      trace: opts.trace,
      headed: opts.headed,
      foundryApp: opts.foundryApp,
      allowAutoDiscover: !(opts.ci || opts.ciUpdate)
    });
  } else {
    let caseFilter = opts.cases.length ? opts.cases : null;
    if (opts.mode === "b2") {
      validateCaseFilter(caseFilter, B2_CASE_IDS, "Mode B2");
    } else {
      validateCaseFilter(caseFilter, GPU_CASE_IDS, "GPU");
    }

    const foundryAppPath = discoverFoundryAppPath(opts.foundryApp);
    if (!foundryAppPath && !opts.foundryUrl) {
      throw new Error("Foundry v14 installation not found. Install Foundry VTT or pass --foundry-app=<path>.");
    }
    const dataDir = opts.foundryData ?? join(REPO_ROOT, ".bench-foundry-data");
    if (!opts.foundryUrl) {
      assertSafeBenchDataDir(dataDir);
    }
    const needsSeed = opts.seed || !isSnapshotCurrent({ repoRoot: REPO_ROOT, foundryAppPath, dataDir });

    if (!opts.foundryUrl && needsSeed) {
      await seedBenchmarkWorld({
        repoRoot: REPO_ROOT,
        foundryAppPath,
        dataDir,
        headless: !opts.headed && opts.mode !== "gpu"
      });
    }

    const git = readGitState(REPO_ROOT);

    if (opts.mode === "b2") {
      if (opts.foundryUrl && !caseFilter) {
        if (!opts.json) {
          console.log("--foundry-url active: skipping b2/world-load and running interactive Scenarios 2-5.");
        }
        caseFilter = ["b2/agent-sheet", "b2/roll-damage", "b2/combat-gc", "b2/compendium-browser"];
      }
      const includesWorldLoad = !caseFilter || caseFilter.includes("b2/world-load");
      const reportedBundleMode = opts.bundle ?? (includesWorldLoad ? "matrix" : "dev");
      const b2Out = await runB2Suite({
        repoRoot: REPO_ROOT,
        foundryAppPath,
        dataDir,
        foundryUrl: opts.foundryUrl,
        caseFilter,
        bundleMode: opts.bundle,
        latency: opts.latency,
        throttle: opts.throttle,
        iters: opts.itersExplicit ? opts.iters : null,
        trace: opts.trace,
        allowMutation: opts.allowMutation
      });
      report = buildEnvelope({
        env: {
          mode: "b2",
          chromium: b2Out.chromium ?? null,
          foundryMode: "local-foundry-v14",
          bundleMode: reportedBundleMode,
          throttle: opts.throttle,
          latencyMs: includesWorldLoad ? (opts.latency ?? "matrix") : 0,
          gitSha: git.gitSha,
          dirty: git.dirty
        },
        cases: b2Out.cases
      });
    } else {
      const gpuOut = await runGpuSuite({
        repoRoot: REPO_ROOT,
        foundryAppPath,
        dataDir,
        caseFilter,
        allowSoftwareWebGL: opts.allowSoftwareWebGL,
        idleMs: opts.idleMs,
        iters: opts.itersExplicit ? opts.iters : 5,
        trace: opts.trace
      });
      report = buildEnvelope({
        env: {
          mode: "gpu",
          chromium: gpuOut.chromium ?? null,
          webglRenderer: gpuOut.webgl?.renderer ?? null,
          foundryMode: "local-foundry-v14-gpu",
          bundleMode: "dev",
          throttle: 1,
          latencyMs: 0,
          gitSha: git.gitSha,
          dirty: git.dirty
        },
        cases: gpuOut.cases
      });
    }
  }

  if (opts.out) writeOut(opts.out, report);

  if (opts.ciUpdate) {
    const browserBudgets = buildBrowserCiBudgets(report);
    saveBrowserCiBudgets(opts.budgetsPath, browserBudgets);
    if (!opts.json) {
      console.log(`Updated browser CI budgets in ${opts.budgetsPath}`);
    }
  } else if (opts.ci) {
    const budgets = loadBrowserCiBudgets(opts.budgetsPath);
    const gate = evaluateBrowserCiGate(report, budgets);
    for (const advisory of gate.advisories) console.warn(`ADVISORY: ${advisory}`);
    if (!gate.ok) {
      for (const failure of gate.failures) console.error(`CI GATE FAIL: ${failure}`);
      process.exitCode = 1;
    } else if (!opts.json) {
      console.log(`Browser CI Gate passed (${gate.checksPassed} checks).`);
    }
  }

  if (opts.baseline) {
    const failures = printBaselineComparison(opts.baseline, report, { force: opts.force, json: opts.json });
    if (failures > 0) process.exitCode = 1;
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatBrowserSummaryTable(report));
  }
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) {
  main().catch(err => {
    console.error(err?.stack || err?.message || String(err));
    process.exit(1);
  });
}
