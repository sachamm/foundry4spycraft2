/**
 * Shared statistics, schemaVersion: 1 JSON envelope, and A/B comparison gates
 * for the Spycraft 2.0 benchmark suites.
 */
import os from "node:os";

export const SCHEMA_VERSION = 1;

/**
 * Deterministic 32-bit PRNG (Mulberry32). Never uses Date.now() or Math.random().
 * @param {number} [seed]
 * @returns {() => number}
 */
export function createPrng(seed = 0x51a7c4e2) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Linear-interpolation quantile over an already sorted ascending array of finite numbers.
 * @param {number[]} sorted
 * @param {number} q
 * @returns {number}
 */
export function quantile(sorted, q) {
  if (!Array.isArray(sorted) || sorted.length === 0) {
    throw new Error("quantile() requires a non-empty array.");
  }
  if (q <= 0) return sorted[0];
  if (q >= 1) return sorted[sorted.length - 1];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/**
 * Summarize measured sample values.
 * Enforces percentile gating across all tracks:
 * - `p95` is emitted only when `N >= 100`
 * - `p99` is emitted only when `N >= 300`
 *
 * @param {number[]} values
 * @returns {{ median: number, iqr: number, madPct: number, max: number, p95?: number, p99?: number }}
 */
export function summarizeSamples(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error("summarizeSamples() requires at least one measurement.");
  }
  const finite = values.filter(Number.isFinite);
  if (finite.length !== values.length) {
    throw new Error("summarizeSamples() received non-finite measurements.");
  }
  const sorted = [...finite].sort((a, b) => a - b);
  const n = sorted.length;
  const median = quantile(sorted, 0.5);
  const q25 = quantile(sorted, 0.25);
  const q75 = quantile(sorted, 0.75);
  const iqr = q75 - q25;
  const absDevs = sorted.map(v => Math.abs(v - median)).sort((a, b) => a - b);
  const mad = quantile(absDevs, 0.5);
  const madPct = median > 0 ? (mad / median) * 100 : 0;
  const max = sorted[n - 1];

  const timing = { median, iqr, madPct, max };
  if (n >= 100) timing.p95 = quantile(sorted, 0.95);
  if (n >= 300) timing.p99 = quantile(sorted, 0.99);
  return timing;
}

/**
 * Build the canonical `schemaVersion: 1` benchmark output envelope.
 * @param {object} [options]
 * @param {object} [options.env]
 * @param {Record<string, object>} [options.cases]
 * @returns {object}
 */
export function buildEnvelope({ env = {}, cases = {} } = {}) {
  const cpuModel = os.cpus()?.[0]?.model ?? "unknown";
  return {
    schemaVersion: SCHEMA_VERSION,
    env: {
      node: process.versions.node,
      v8: process.versions.v8,
      chromium: null,
      webglRenderer: null,
      os: process.platform,
      cpuModel,
      foundryMode: null,
      bundleMode: "dev",
      throttle: 1,
      latencyMs: 0,
      gitSha: null,
      dirty: false,
      timestamp: new Date().toISOString(),
      ...env
    },
    cases
  };
}

/**
 * Hierarchical fork-clustered bootstrap for `median(B) / median(A)`.
 * Resamples fork clusters with replacement, then batches within each selected fork.
 *
 * @param {number[][]} baseByFork
 * @param {number[][]} headByFork
 * @param {{ resamples?: number, seed?: number }} [options]
 * @returns {{ ratio: number, ciLow: number, ciHigh: number, excludesOne: boolean, resamples: number }}
 */
export function forkClusterBootstrapRatio(baseByFork, headByFork, { resamples = 2000, seed = 0x13579bdf } = {}) {
  if (!Array.isArray(baseByFork) || !baseByFork.length || !Array.isArray(headByFork) || !headByFork.length) {
    throw new Error("forkClusterBootstrapRatio() requires non-empty fork arrays.");
  }
  const cleanA = baseByFork.map(f => f.filter(Number.isFinite)).filter(f => f.length > 0);
  const cleanB = headByFork.map(f => f.filter(Number.isFinite)).filter(f => f.length > 0);
  if (!cleanA.length || !cleanB.length) {
    throw new Error("forkClusterBootstrapRatio() requires non-empty fork sample clusters.");
  }

  const flatA = cleanA.flat().sort((a, b) => a - b);
  const flatB = cleanB.flat().sort((a, b) => a - b);
  const medA = quantile(flatA, 0.5);
  const medB = quantile(flatB, 0.5);
  const ratio = medA > 0 ? medB / medA : 1;

  const rng = createPrng(seed);
  const ratios = new Array(resamples);
  const sampleClusters = clusters => {
    const out = [];
    const r = clusters.length;
    for (let f = 0; f < r; f++) {
      const cluster = clusters[Math.floor(rng() * r)];
      const m = cluster.length;
      for (let j = 0; j < m; j++) {
        out.push(cluster[Math.floor(rng() * m)]);
      }
    }
    out.sort((a, b) => a - b);
    return quantile(out, 0.5);
  };

  for (let i = 0; i < resamples; i++) {
    const bootA = sampleClusters(cleanA);
    const bootB = sampleClusters(cleanB);
    ratios[i] = bootA > 0 ? bootB / bootA : 1;
  }
  ratios.sort((a, b) => a - b);

  // 99% two-sided confidence interval
  const ciLow = quantile(ratios, 0.005);
  const ciHigh = quantile(ratios, 0.995);
  return {
    ratio,
    ciLow,
    ciHigh,
    excludesOne: ciLow > 1.0 || ciHigh < 1.0,
    resamples
  };
}

/**
 * Evaluate A/B regression or speedup using both the statistical gate (99% fork-clustered CI)
 * and the practical effect floor (`max(minPct, 3 * 1.4826 * baselineMADPct)` and `|absDelta| > 0.05 ms`).
 *
 * @param {object} baseCase
 * @param {object} headCase
 * @param {{ mode?: "compare"|"baseline", resamples?: number, seed?: number }} [options]
 */
export function compareCaseMetrics(baseCase, headCase, { mode = "compare", resamples = 2000, seed = 0x13579bdf } = {}) {
  const medA = baseCase?.timing?.median ?? 0;
  const medB = headCase?.timing?.median ?? 0;
  const absDelta = medB - medA;
  const pctDelta = medA > 0 ? ((medB - medA) / medA) * 100 : 0;

  const baselineMadPct = baseCase?.timing?.madPct ?? 0;
  const robustSigmaPct = 1.4826 * baselineMadPct;
  const minPct = mode === "compare" ? 5 : 15;
  const practicalFloorPct = Math.max(minPct, 3 * robustSigmaPct);
  const practicalPass = Math.abs(pctDelta) > practicalFloorPct && Math.abs(absDelta) > 0.05;

  const baseRaw = baseCase?.samples?.rawByFork;
  const headRaw = headCase?.samples?.rawByFork;
  const bootstrap =
    Array.isArray(baseRaw) && baseRaw.length && Array.isArray(headRaw) && headRaw.length
      ? forkClusterBootstrapRatio(baseRaw, headRaw, { resamples, seed })
      : null;

  const baseChecksum = baseCase?.checksum ?? null;
  const headChecksum = headCase?.checksum ?? null;
  const checksumMismatch = baseChecksum || headChecksum ? baseChecksum !== headChecksum : false;

  const statPass = bootstrap ? bootstrap.excludesOne : false;
  const significant = !checksumMismatch && statPass && practicalPass;
  const verdict = checksumMismatch
    ? "invalid-checksum"
    : significant
      ? pctDelta > 0
        ? "regression"
        : "improvement"
      : "unchanged";

  const kbA = baseCase?.alloc?.kbPerOp ?? null;
  const kbB = headCase?.alloc?.kbPerOp ?? null;
  const allocDelta =
    Number.isFinite(kbA) && Number.isFinite(kbB)
      ? { kbA, kbB, deltaKb: kbB - kbA, pctDelta: kbA > 0 ? ((kbB - kbA) / kbA) * 100 : 0 }
      : null;

  return {
    medianA: medA,
    medianB: medB,
    absDelta,
    pctDelta,
    robustSigmaPct,
    practicalFloorPct,
    practicalPass,
    statPass,
    significant,
    checksumMismatch,
    verdict,
    bootstrap,
    allocDelta
  };
}

/**
 * Guard baseline/A-B comparisons against mismatched environments.
 * Refuses static baseline comparison (unless `force: true`) when `foundryMode` differs.
 *
 * @param {object} baseEnv
 * @param {object} headEnv
 * @param {{ mode?: "compare"|"baseline", force?: boolean }} [options]
 * @returns {{ ok: boolean, reason: string|null, warnings: string[] }}
 */
export function checkEnvCompatibility(baseEnv = {}, headEnv = {}, { mode = "baseline", force = false } = {}) {
  const warnings = [];
  if (
    mode === "baseline" &&
    baseEnv.foundryMode &&
    headEnv.foundryMode &&
    baseEnv.foundryMode !== headEnv.foundryMode
  ) {
    if (!force) {
      return {
        ok: false,
        reason: `Refusing baseline comparison: foundryMode mismatch (baseline=${baseEnv.foundryMode}, current=${headEnv.foundryMode}). Pass --force to override.`,
        warnings
      };
    }
    warnings.push(`foundryMode mismatch forced (baseline=${baseEnv.foundryMode}, current=${headEnv.foundryMode}).`);
  }

  for (const field of ["node", "v8", "cpuModel", "os", "bundleMode"]) {
    if (baseEnv[field] && headEnv[field] && baseEnv[field] !== headEnv[field]) {
      warnings.push(`Environment mismatch on ${field}: baseline=${baseEnv[field]}, current=${headEnv[field]}.`);
    }
  }
  return { ok: true, reason: null, warnings };
}
