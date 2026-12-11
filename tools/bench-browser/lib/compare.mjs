/**
 * Browser benchmark formatting and interleaved A/B comparison helpers,
 * sharing Track A's `createCompareWorktree` and `compareCaseMetrics`.
 */
import { createCompareWorktree } from "../../bench/lib/compare.mjs";
import { compareCaseMetrics, summarizeSamples } from "../../bench/lib/stats.mjs";

export const padRow = cols => cols.map(([v, w, right]) => String(v)[right ? "padStart" : "padEnd"](w)).join(" ");

export function formatBrowserSummaryTable(report) {
  const lines = [
    `Spycraft Track B Benchmark (mode=${report.env.mode ?? "b1"}, schemaVersion=${report.schemaVersion}, chromium=${report.env.chromium ?? "n/a"}, webgl=${report.env.webglRenderer ?? "n/a"}, throttle=${report.env.throttle}x, latency=${report.env.latencyMs}ms)`,
    `${padRow([
      ["Case", 32],
      ["Regime", 8],
      ["Med (ms)", 9, 1],
      ["IQR", 8, 1],
      ["MAD%", 7, 1],
      ["Max", 9, 1],
      ["Nodes", 7, 1],
      ["FSL", 5, 1],
      ["LoAF", 5, 1],
      ["Evt", 5, 1]
    ])} Metrics`
  ];
  for (const [id, c] of Object.entries(report.cases ?? {})) {
    const t = c.timing ?? {};
    const nodes = c.dom?.nodes ?? c.cdp?.nodes ?? "-";
    const fsl = c.trace?.fsl?.moduleCount ?? "-";
    const loaf = c.browser?.loafCount ?? "-";
    const evt = c.browser?.eventCount ?? "-";
    const extra = {};
    if (Number.isFinite(c.cdp?.layoutMs)) extra.layoutMs = Number(c.cdp.layoutMs.toFixed(2));
    if (Number.isFinite(c.cdp?.recalcStyleMs)) extra.styleMs = Number(c.cdp.recalcStyleMs.toFixed(2));
    if (c.probe?.enrichCalls !== undefined) extra.enrich = c.probe.enrichCalls;
    if (c.probe?.prepareDataCount !== undefined) extra.prep = c.probe.prepareDataCount;
    if (c.socket?.totalFrames !== undefined) extra.sock = c.socket.totalFrames;
    lines.push(
      `${padRow([
        [id, 32],
        [c.regime ?? "warm", 8],
        [Number(t.median ?? 0).toFixed(2), 9, 1],
        [Number(t.iqr ?? 0).toFixed(2), 8, 1],
        [`${Number(t.madPct ?? 0).toFixed(1)}%`, 7, 1],
        [Number(t.max ?? 0).toFixed(2), 9, 1],
        [nodes, 7, 1],
        [fsl, 5, 1],
        [loaf, 5, 1],
        [evt, 5, 1]
      ])} ${Object.keys(extra).length ? JSON.stringify(extra) : ""}`
    );
  }
  return lines.join("\n");
}

export function aggregateForkCase(sampleCase, byFork) {
  const flat = byFork.flat().filter(Number.isFinite);
  return {
    ...sampleCase,
    timing: summarizeSamples(flat),
    samples: { ...(sampleCase.samples ?? {}), rawByFork: byFork }
  };
}

/**
 * Compare a browser baseline case vs current case, supporting signed idle-overhead
 * CPU deltas (where baseline median may be <= 0) as well as standard ratio cases.
 */
export function compareBrowserBaselineCase(baseCase, currCase) {
  const baseChecksum = baseCase?.checksum ?? null;
  const currChecksum = currCase?.checksum ?? null;
  if ((baseChecksum || currChecksum) && baseChecksum !== currChecksum) {
    return {
      medianA: baseCase?.timing?.median ?? 0,
      medianB: currCase?.timing?.median ?? 0,
      absDelta: (currCase?.timing?.median ?? 0) - (baseCase?.timing?.median ?? 0),
      pctDelta: 0,
      checksumMismatch: true,
      verdict: "invalid-checksum"
    };
  }

  const isSignedIdle =
    currCase?.regime === "idle" ||
    baseCase?.regime === "idle" ||
    (baseCase?.timing?.median ?? 1) <= 0 ||
    (currCase?.timing?.median ?? 1) <= 0;
  if (isSignedIdle) {
    const medA = baseCase?.timing?.median ?? 0;
    const medB = currCase?.timing?.median ?? 0;
    const absDelta = medB - medA;
    const pctDelta = medA > 0 ? (absDelta / medA) * 100 : null;
    const windowMs = Math.max(100, currCase?.idleWindowMs ?? baseCase?.idleWindowMs ?? 10000);
    const floorMs = Math.max(5, windowMs * 0.0005, 2 * (baseCase?.timing?.iqr ?? 0));
    const verdict = absDelta > floorMs ? "regression" : absDelta < -floorMs ? "improvement" : "unchanged";
    return { medianA: medA, medianB: medB, absDelta, pctDelta, floorMs, checksumMismatch: false, verdict };
  }

  return compareCaseMetrics(baseCase, currCase, { mode: "baseline" });
}

/** Interleaved A/B comparison across `ref` and `HEAD` for Mode B1 browser cases. */
export async function runBrowserCompare({
  repoRoot,
  ref,
  forks = 5,
  json = false,
  runCasesForRoot,
  onWriteReport,
  onAbortCleanup
}) {
  const worktree = createCompareWorktree(repoRoot, ref);
  for (const w of worktree.warnings) console.warn(`WARNING: ${w}`);
  let cleanedUp = false;
  const cleanup = async () => {
    if (cleanedUp) return;
    cleanedUp = true;
    await onAbortCleanup?.();
    worktree.cleanup();
  };
  const onSignal = () => {
    void cleanup().finally(() => process.exit(130));
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);

  try {
    const acc = new Map();
    for (let f = 0; f < forks; f++) {
      const order = f % 2 === 1 ? [repoRoot, worktree.worktreeDir] : [worktree.worktreeDir, repoRoot];
      for (const root of order) {
        const key = root === worktree.worktreeDir ? "A" : "B";
        const rep = await runCasesForRoot(root, f);
        for (const [id, c] of Object.entries(rep.cases)) {
          if (!acc.has(id)) acc.set(id, { A: [], B: [], sampleA: null, sampleB: null });
          const entry = acc.get(id);
          entry[key].push(c.samples.rawByFork.flat());
          entry[`sample${key}`] = c;
        }
      }
    }

    const comparisons = {};
    let [regressions, invalidChecksums] = [0, 0];
    if (!json) {
      console.log(
        `\nInterleaved Browser A/B Compare: A=${ref}@${worktree.sha.slice(0, 12)} vs B=HEAD (forks=${forks})`
      );
      console.log(
        padRow([
          ["Case", 32],
          ["A (ms)", 8, 1],
          ["B (ms)", 8, 1],
          ["Delta%", 8, 1],
          ["99% CI", 17, 1],
          ["Floor%", 7, 1],
          ["Verdict", 16, 1]
        ])
      );
    }

    for (const [id, row] of acc.entries()) {
      if (!row.A.length || !row.B.length) continue;
      const caseA = aggregateForkCase(row.sampleA, row.A);
      const caseB = aggregateForkCase(row.sampleB, row.B);
      const cmp = compareCaseMetrics(caseA, caseB, { mode: "compare" });
      comparisons[id] = { base: caseA, head: caseB, comparison: cmp };
      if (cmp.verdict === "regression") regressions += 1;
      if (cmp.verdict === "invalid-checksum") invalidChecksums += 1;
      if (!json) {
        const ciText = cmp.bootstrap ? `[${cmp.bootstrap.ciLow.toFixed(3)},${cmp.bootstrap.ciHigh.toFixed(3)}]` : "n/a";
        console.log(
          padRow([
            [id, 32],
            [cmp.medianA.toFixed(2), 8, 1],
            [cmp.medianB.toFixed(2), 8, 1],
            [`${cmp.pctDelta >= 0 ? "+" : ""}${cmp.pctDelta.toFixed(1)}%`, 8, 1],
            [ciText, 17, 1],
            [`${cmp.practicalFloorPct.toFixed(1)}%`, 7, 1],
            [cmp.verdict, 16, 1]
          ])
        );
        if (cmp.checksumMismatch) console.error(`CHECKSUM MISMATCH ${id}: A=${caseA.checksum} vs B=${caseB.checksum}`);
      }
    }

    const payload = { ref, baseSha: worktree.sha, forks, regressions, invalidChecksums, comparisons };
    if (onWriteReport) {
      await onWriteReport(payload);
    }
    return payload;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await cleanup();
  }
}
