/**
 * Shared statistics, schemaVersion: 1 JSON envelope, and A/B comparison gates
 * for the Spycraft 2.0 benchmark suites.
 */
import os from "node:os";

export const SCHEMA_VERSION = 1;

/** Deterministic 32-bit Mulberry32 PRNG. */
export function createPrng(seed = 0x51a7c4e2) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Linear-interpolation quantile over sorted finite numbers. */
export function quantile(sorted, q) {
  if (!Array.isArray(sorted) || sorted.length === 0) throw new Error("quantile() requires a non-empty array.");
  if (q <= 0) return sorted[0];
  if (q >= 1) return sorted[sorted.length - 1];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return lo === hi ? sorted[lo] : sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** Summarize samples (`p95` only when `N >= 100`, `p99` only when `N >= 300`). */
export function summarizeSamples(values) {
  if (!Array.isArray(values) || values.length === 0)
    throw new Error("summarizeSamples() requires at least one measurement.");
  const finite = values.filter(Number.isFinite);
  if (finite.length !== values.length) throw new Error("summarizeSamples() received non-finite measurements.");
  const sorted = [...finite].sort((a, b) => a - b);
  const n = sorted.length;
  const median = quantile(sorted, 0.5);
  const iqr = quantile(sorted, 0.75) - quantile(sorted, 0.25);
  const mad = quantile(
    sorted.map(v => Math.abs(v - median)).sort((a, b) => a - b),
    0.5
  );
  const timing = { median, iqr, madPct: median > 0 ? (mad / median) * 100 : 0, max: sorted[n - 1] };
  if (n >= 100) timing.p95 = quantile(sorted, 0.95);
  if (n >= 300) timing.p99 = quantile(sorted, 0.99);
  return timing;
}

/** Build canonical schemaVersion: 1 output envelope. */
export function buildEnvelope({ env = {}, cases = {} } = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    env: {
      node: process.versions.node,
      v8: process.versions.v8,
      chromium: null,
      webglRenderer: null,
      os: process.platform,
      cpuModel: os.cpus()?.[0]?.model ?? "unknown",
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

/** Hierarchical fork-clustered bootstrap 99% CI for `median(B) / median(A)`. */
export function forkClusterBootstrapRatio(baseByFork, headByFork, { resamples = 2000, seed = 0x13579bdf } = {}) {
  const clean = rows => (Array.isArray(rows) ? rows.map(f => f.filter(Number.isFinite)).filter(f => f.length > 0) : []);
  const cleanA = clean(baseByFork);
  const cleanB = clean(headByFork);
  if (!cleanA.length || !cleanB.length)
    throw new Error("forkClusterBootstrapRatio() requires non-empty fork clusters.");

  const med = arr =>
    quantile(
      [...arr].sort((a, b) => a - b),
      0.5
    );
  const medA = med(cleanA.flat());
  const medB = med(cleanB.flat());
  const rng = createPrng(seed);
  const ratios = new Array(resamples);
  const sampleClusters = clusters => {
    const out = [];
    for (let f = 0; f < clusters.length; f++) {
      const c = clusters[Math.floor(rng() * clusters.length)];
      for (let j = 0; j < c.length; j++) out.push(c[Math.floor(rng() * c.length)]);
    }
    return med(out);
  };
  for (let i = 0; i < resamples; i++) {
    const bootA = sampleClusters(cleanA);
    ratios[i] = bootA > 0 ? sampleClusters(cleanB) / bootA : 1;
  }
  ratios.sort((a, b) => a - b);
  const ciLow = quantile(ratios, 0.005);
  const ciHigh = quantile(ratios, 0.995);
  return { ratio: medA > 0 ? medB / medA : 1, ciLow, ciHigh, excludesOne: ciLow > 1.0 || ciHigh < 1.0, resamples };
}

/** Evaluate A/B verdict using checksum, 99% fork-clustered CI, and practical effect floor. */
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
