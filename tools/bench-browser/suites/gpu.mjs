/**
 * Real-GPU Canvas & Idle Benchmark Suite (`npm run bench:gpu`).
 * Runs headed hardware-GPU Chromium in a visible, non-minimized 1366x768 window,
 * asserts UNMASKED_RENDERER_WEBGL is not SwiftShader/software (unless overridden),
 * uses `gpu,cc,viz` trace categories, and measures Canvas Token Drag + 10s Idle deltas.
 */
import { createHash } from "node:crypto";
import { chromium } from "@playwright/test";

import { summarizeSamples } from "../../bench/lib/stats.mjs";
import {
  createFoundryClientContext,
  DEFAULT_WORLD_ID,
  ensureFoundryLicense,
  isSoftwareWebGLRenderer,
  joinWorldAsUser,
  launchChromiumForFoundry,
  restoreWorldSnapshot,
  stageBenchProbe,
  stageSystem,
  startFoundryServer
} from "../foundry-harness.mjs";
import {
  afterPaintInPage,
  diffCdpMetrics,
  parseTraceResults,
  runWithTrace,
  TRACE_CATEGORIES_GPU,
  trustedMouseDrag,
  validateCaseFilter
} from "../metrics.mjs";
import { attachSocketInspector, captureSettleAnchor, waitForSettle } from "../socket-inspector.mjs";

export const GPU_CASE_IDS = ["gpu/token-drag", "gpu/idle-overhead"];

const hashText = text => createHash("sha256").update(String(text)).digest("hex").slice(0, 24);
const IDLE_WINDOW_MS = 10000;

/** Probe WebGL vendor and unmasked renderer string in the active Chromium page. */
export async function probeWebGLRenderer(page) {
  return page.evaluate(() => {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
    if (!gl) return { supported: false, vendor: "", renderer: "" };
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    return {
      supported: true,
      vendor: ext ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) ?? "") : String(gl.getParameter(gl.VENDOR) ?? ""),
      renderer: ext
        ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? "")
        : String(gl.getParameter(gl.RENDERER) ?? "")
    };
  });
}

async function measureWindow(page, cdp, durationMs, { trace = false } = {}) {
  await cdp.collectGarbage();
  const before = await cdp.snapshotMetrics({ gc: false });
  await page.evaluate(() => {
    globalThis.__gpuWin = globalThis.__sc2Bench.beginWindow({ trackRaf: true });
  });

  await new Promise(r => setTimeout(r, durationMs));

  const win = await page.evaluate(() => globalThis.__sc2Bench.endWindow(globalThis.__gpuWin));
  const after = await cdp.snapshotMetrics({ gc: true });

  // Collect optional GPU trace in a separate diagnostic pass so tracing overhead never skews CDP/rAF deltas.
  let traceSummary = null;
  if (trace) {
    traceSummary = parseTraceResults(
      await runWithTrace(cdp, TRACE_CATEGORIES_GPU, async () => {
        await page.evaluate(() => globalThis.__sc2Bench.markStart("sc2:start"));
        await new Promise(r => setTimeout(r, durationMs));
        await page.evaluate(() => globalThis.__sc2Bench.markEnd("sc2:end"));
      }),
      { includeGpu: true }
    );
  }

  return {
    durationMs,
    cdp: diffCdpMetrics(before, after),
    raf: win.raf,
    loafCount: win.loafCount,
    loafBlockingMs: win.loafBlockingMs,
    ...(traceSummary ? { trace: traceSummary } : {})
  };
}

/** Toggle core.noCanvas and perform a full Foundry page reload cleanly. */
async function reloadWithNoCanvas(page, inspector, { baseUrl, noCanvas, username = "GC" }) {
  await page.evaluate(val => {
    window.localStorage.setItem("core.noCanvas", JSON.stringify(Boolean(val)));
    window.localStorage.setItem("core.maxFPS", "60");
    window.localStorage.setItem("core.performanceMode", "0");
    if (globalThis.game?.settings) {
      return Promise.all([
        globalThis.game.settings.set("core", "noCanvas", Boolean(val)),
        globalThis.game.settings.set("core", "maxFPS", 60),
        globalThis.game.settings.set("core", "performanceMode", 0)
      ]).catch(() => {});
    }
    return null;
  }, noCanvas);

  await joinWorldAsUser(page, { baseUrl, username });
  if (!noCanvas) {
    await page.waitForFunction(
      () => Boolean(globalThis.canvas?.ready && globalThis.canvas?.tokens?.placeables?.length),
      null,
      {
        timeout: 45000
      }
    );
  }
  await waitForSettle(page, inspector, { startTs: 0, quietMs: 250 });
}

/** GPU Scenario 1: Canvas Token Drag via worldTransform.apply and trusted mouse steps. */
export async function runCanvasTokenDragScenario(page, cdp, inspector, { iters = 5, trace = false } = {}) {
  const dragTimes = [];
  const finalPositions = [];
  let traceSummary = null;

  const tokenMovedPredicate = ({ tokenId, origX, expectedDir }) => {
    const tok =
      globalThis.canvas?.tokens?.get?.(tokenId) ?? globalThis.canvas?.tokens?.placeables?.find?.(t => t.id === tokenId);
    if (!tok) return false;
    const dx = tok.document.x - origX;
    return expectedDir > 0 ? dx >= 100 : dx <= -100;
  };

  for (let i = 0; i < iters; i++) {
    const dir = i % 2 === 0 ? 1 : -1;
    const targetPts = await page.evaluate(async sign => {
      const c = globalThis.canvas;
      const token = c?.tokens?.placeables?.[0];
      if (!token) throw new Error("No canvas token placeable available for gpu/token-drag.");
      await token.control({ releaseOthers: true });
      const center = token.center ?? { x: token.x + 50, y: token.y + 50 };
      await c.pan({ x: center.x, y: center.y, scale: 1 });
      await globalThis.__sc2Bench?.afterPaint?.();

      const worldPt = { x: center.x, y: center.y };
      const destWorld = { x: center.x + 200 * sign, y: center.y };
      const screenStart = c.stage.worldTransform.apply(worldPt);
      const screenEnd = c.stage.worldTransform.apply(destWorld);
      const rect = (c.app?.view ?? document.querySelector("#board"))?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      return {
        tokenId: token.id,
        origX: token.document.x,
        expectedDir: sign,
        from: { x: rect.left + screenStart.x, y: rect.top + screenStart.y },
        to: { x: rect.left + screenEnd.x, y: rect.top + screenEnd.y }
      };
    }, dir);

    await cdp.collectGarbage();
    await inspector.drainAndReset();
    const anchor = await captureSettleAnchor(page, inspector);
    await trustedMouseDrag(page, targetPts.from, targetPts.to, { steps: 10 });
    const settled = await waitForSettle(page, inspector, {
      anchor,
      requireActivity: true,
      expectedCondition: tokenMovedPredicate,
      expectedArgs: { tokenId: targetPts.tokenId, origX: targetPts.origX, expectedDir: targetPts.expectedDir },
      quietMs: 100
    });
    const finalX = await page.evaluate(
      id =>
        (globalThis.canvas?.tokens?.get?.(id) ?? globalThis.canvas?.tokens?.placeables?.find?.(t => t.id === id))
          ?.document?.x ?? null,
      targetPts.tokenId
    );
    finalPositions.push(finalX);
    dragTimes.push(settled.elapsedMs);
  }

  if (trace) {
    const pts = await page.evaluate(async () => {
      const c = globalThis.canvas;
      const token = c.tokens.placeables[0];
      await token.control({ releaseOthers: true });
      const center = token.center ?? { x: token.x + 50, y: token.y + 50 };
      await c.pan({ x: center.x, y: center.y, scale: 1 });
      const s1 = c.stage.worldTransform.apply(center);
      const s2 = c.stage.worldTransform.apply({ x: center.x + 200, y: center.y });
      const rect = (c.app?.view ?? document.querySelector("#board"))?.getBoundingClientRect?.() ?? { left: 0, top: 0 };
      return {
        tokenId: token.id,
        origX: token.document.x,
        expectedDir: 1,
        from: { x: rect.left + s1.x, y: rect.top + s1.y },
        to: { x: rect.left + s2.x, y: rect.top + s2.y }
      };
    });
    traceSummary = parseTraceResults(
      await runWithTrace(cdp, TRACE_CATEGORIES_GPU, async () => {
        await inspector.drainAndReset();
        const anchor = await captureSettleAnchor(page, inspector);
        await page.evaluate(() => globalThis.__sc2Bench.markStart("sc2:start"));
        await trustedMouseDrag(page, pts.from, pts.to, { steps: 10 });
        await waitForSettle(page, inspector, {
          anchor,
          requireActivity: true,
          expectedCondition: tokenMovedPredicate,
          expectedArgs: { tokenId: pts.tokenId, origX: pts.origX, expectedDir: pts.expectedDir },
          quietMs: 100
        });
        await page.evaluate(() => globalThis.__sc2Bench.markEnd("sc2:end"));
      }),
      { includeGpu: true }
    );
  }

  return {
    regime: "warm",
    samples: { forks: 1, perFork: dragTimes.length, batchSize: 1, unit: "ms", rawByFork: [dragTimes] },
    timing: summarizeSamples(dragTimes),
    finalPositions,
    ...(traceSummary ? { trace: traceSummary } : {}),
    checksum: hashText(JSON.stringify({ moves: dragTimes.length, finalPositions }))
  };
}

/** GPU Scenario 2: 10s Idle Canvas & Tooltip Overhead (delta over Baseline B). */
export async function runGpuIdleOverheadScenario(
  page,
  cdp,
  inspector,
  { baseUrl, idleMs = IDLE_WINDOW_MS, trace = false } = {}
) {
  // Baseline A: core.noCanvas = true (after full reload), 0 Spycraft apps open.
  await reloadWithNoCanvas(page, inspector, { baseUrl, noCanvas: true });
  const baselineA = await measureWindow(page, cdp, idleMs, { trace });

  // Baseline B: core.noCanvas = false (after full reload), scene loaded, 0 Spycraft apps open.
  await reloadWithNoCanvas(page, inspector, { baseUrl, noCanvas: false });
  const baselineB = await measureWindow(page, cdp, idleMs, { trace });

  // Test C: core.noCanvas = false, heavy Agent sheet + GC Console open, idle.
  await page.evaluate(async () => {
    const actor = globalThis.game.actors.find(a => a.type === "agent");
    if (actor) await actor.sheet.render({ force: true });
    await globalThis.game.spycraft2?.gc?.open?.({ window: true });
    await globalThis.__sc2Bench?.afterPaint?.();
  });
  const testC = await measureWindow(page, cdp, idleMs, { trace });

  // Test D: Same as Test C with active Spycraft tooltip triggered & held visible.
  const tipBox = await page.evaluate(() => {
    const el = document.querySelector(".application [data-tooltip], .window-app [data-tooltip]");
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  });
  if (tipBox) {
    await page.mouse.move(tipBox.x, tipBox.y);
    await afterPaintInPage(page);
  }
  const testD = await measureWindow(page, cdp, idleMs, { trace });

  const delta = (target, base) => ({
    scriptMs: Number((target.cdp.scriptMs - base.cdp.scriptMs).toFixed(3)),
    recalcStyleMs: Number((target.cdp.recalcStyleMs - base.cdp.recalcStyleMs).toFixed(3)),
    layoutMs: Number((target.cdp.layoutMs - base.cdp.layoutMs).toFixed(3)),
    nodesDelta: target.cdp.nodes - base.cdp.nodes,
    gt16_7msDelta: (target.raf?.gt16_7ms ?? 0) - (base.raf?.gt16_7ms ?? 0),
    gt33_3msDelta: (target.raf?.gt33_3ms ?? 0) - (base.raf?.gt33_3ms ?? 0)
  });

  const deltaC = delta(testC, baselineB);
  const deltaD = delta(testD, baselineB);
  const rawDeltas = [deltaC.scriptMs, deltaD.scriptMs];

  return {
    regime: "idle",
    idleWindowMs: idleMs,
    samples: {
      forks: 1,
      perFork: rawDeltas.length,
      batchSize: 1,
      unit: "ms",
      rawByFork: [rawDeltas]
    },
    timing: summarizeSamples(rawDeltas),
    baselines: { A_noCanvas: baselineA, B_emptyCanvas: baselineB },
    tests: { C_appsIdle: testC, D_appsWithTooltip: testD },
    deltasOverBaselineB: { C: deltaC, D: deltaD },
    deltasOverBaselineA: {
      B_canvasCost: delta(baselineB, baselineA),
      C: delta(testC, baselineA),
      D: delta(testD, baselineA)
    },
    checksum: hashText(
      JSON.stringify({ idleWindowMs: idleMs, baselineA: Boolean(baselineA), tooltipHovered: Boolean(tipBox) })
    )
  };
}

/** Run full Real-GPU Canvas & Idle Suite against isolated local Foundry v14 instance. */
export async function runGpuSuite({
  repoRoot,
  foundryAppPath,
  dataDir,
  worldId = DEFAULT_WORLD_ID,
  licenseSourcePath = null,
  caseFilter = null,
  allowSoftwareWebGL = false,
  idleMs = IDLE_WINDOW_MS,
  trace = false
}) {
  validateCaseFilter(caseFilter, GPU_CASE_IDS, "GPU");
  const wants = id => !caseFilter || caseFilter.includes(id);

  ensureFoundryLicense({ dataDir, licenseSourcePath });
  await stageSystem({ repoRoot, dataDir, mode: "dev" });
  await stageBenchProbe({ repoRoot, dataDir });
  await restoreWorldSnapshot(dataDir, worldId);

  const server = await startFoundryServer({ foundryAppPath, dataDir, worldId });
  let browser = null;

  try {
    browser = await launchChromiumForFoundry(chromium, { headed: true, gpu: true });
    const { context, page, cdp } = await createFoundryClientContext(browser, {
      baseUrl: server.url,
      noCanvas: false
    });
    const inspector = await attachSocketInspector(cdp.cdp, page);
    await joinWorldAsUser(page, { baseUrl: server.url, username: "GC" });

    const glInfo = await probeWebGLRenderer(page);
    if (!glInfo.supported || (isSoftwareWebGLRenderer(glInfo.renderer) && !allowSoftwareWebGL)) {
      throw new Error(
        `bench:gpu requires hardware WebGL (detected renderer="${glInfo.renderer || "none"}"). ` +
          "Pass --allow-software-webgl only if running under software emulation intentionally."
      );
    }

    await page.waitForFunction(
      () => Boolean(globalThis.canvas?.ready && globalThis.canvas?.tokens?.placeables?.length),
      null,
      { timeout: 45000 }
    );
    await waitForSettle(page, inspector, { startTs: 0, quietMs: 250 });

    const cases = {};
    if (wants("gpu/token-drag")) {
      cases["gpu/token-drag"] = await runCanvasTokenDragScenario(page, cdp, inspector, { trace });
    }
    if (wants("gpu/idle-overhead")) {
      cases["gpu/idle-overhead"] = await runGpuIdleOverheadScenario(page, cdp, inspector, {
        baseUrl: server.url,
        idleMs,
        trace
      });
    }

    await context.close();
    return {
      chromium: browser.version(),
      webgl: glInfo,
      cases
    };
  } finally {
    if (browser) await browser.close().catch(() => {});
    await server.stop().catch(() => {});
  }
}
