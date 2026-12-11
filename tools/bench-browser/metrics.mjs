/**
 * Shared browser measurement primitives for Track B (Modes B1, B2, and GPU).
 * Implements post-commit paint barriers, trusted input dispatch, LoAF + Event Timing
 * + rAF gap collectors, CDP metric snapshots, and separate-pass Chrome Trace FSL slicing.
 */

export const TRACE_CATEGORIES_B1 =
  "devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.stack,blink.user_timing,toplevel,v8.execute,cc";
export const TRACE_CATEGORIES_GPU = `${TRACE_CATEGORIES_B1},gpu,viz`;

export const DEFAULT_VIEWPORT = { width: 1366, height: 768 };
export const CHROMIUM_LAUNCH_ARGS = [
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows"
];

/**
 * Launch Playwright Chromium cleanly: uses standard headless shell when installed
 * and falls back to full Chromium (`channel: "chromium"`) if headless shell binary is absent.
 */
export async function launchBenchChromium(chromium, { headless = true, args = CHROMIUM_LAUNCH_ARGS } = {}) {
  try {
    return await chromium.launch({ headless, args });
  } catch (err) {
    if (!headless || !/Executable doesn't exist|chrome-headless-shell/i.test(err?.message ?? "")) throw err;
    return chromium.launch({ headless, channel: "chromium", args });
  }
}

const TRACE_PHASES = ["EvaluateScript", "UpdateLayoutTree", "Layout", "PrePaint", "Paint", "CompositeLayers", "Commit"];
const GPU_TRACE_EVENTS = ["Display::DrawAndSwap", "SwapBuffers", "GPUTask", "DrawFrame"];

/** Browser-side collector installed via `page.addInitScript` or `page.evaluate`. */
export function installSc2BenchInPage() {
  if (globalThis.__sc2Bench?.installed) return globalThis.__sc2Bench;

  const afterPaint = ({ record = true } = {}) =>
    new Promise(resolve =>
      requestAnimationFrame(() => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          if (record) api.touchPaint();
          resolve();
        };
        channel.port2.postMessage(null);
      })
    );

  const loafs = [];
  const events = [];
  const rafState = { active: false, id: 0, lastTs: 0, gt16_7ms: 0, gt33_3ms: 0, gt50ms: 0, frames: 0, maxGapMs: 0 };
  let loafObserver = null;
  let eventObserver = null;

  const pushLoafEntries = entries => {
    for (const entry of entries) {
      loafs.push({
        startTime: entry.startTime,
        duration: entry.duration,
        blockingDuration: entry.blockingDuration ?? 0,
        styleAndLayoutStart: entry.styleAndLayoutStart ?? 0,
        scripts: (entry.scripts ?? []).map(s => ({
          sourceURL: s.sourceURL ?? "",
          invoker: s.invoker ?? "",
          forcedStyleAndLayoutDuration: s.forcedStyleAndLayoutDuration ?? 0
        }))
      });
    }
  };

  const pushEventEntries = entries => {
    for (const entry of entries) {
      if (!(entry.interactionId > 0)) continue;
      const processingStart = entry.processingStart ?? entry.startTime;
      const processingEnd = entry.processingEnd ?? processingStart;
      events.push({
        name: entry.name,
        interactionId: entry.interactionId,
        startTime: entry.startTime,
        duration: entry.duration,
        inputDelay: Math.max(0, processingStart - entry.startTime),
        processingDuration: Math.max(0, processingEnd - processingStart),
        presentationDelay: Math.max(0, entry.startTime + entry.duration - processingEnd)
      });
    }
  };

  const flushObservers = () => {
    if (typeof loafObserver?.takeRecords === "function") pushLoafEntries(loafObserver.takeRecords());
    if (typeof eventObserver?.takeRecords === "function") pushEventEntries(eventObserver.takeRecords());
  };

  if (typeof PerformanceObserver === "function") {
    const supported = PerformanceObserver.supportedEntryTypes ?? [];
    if (supported.includes("long-animation-frame")) {
      try {
        loafObserver = new PerformanceObserver(list => pushLoafEntries(list.getEntries()));
        loafObserver.observe({ type: "long-animation-frame", buffered: true });
      } catch {}
    }
    if (supported.includes("event")) {
      try {
        eventObserver = new PerformanceObserver(list => pushEventEntries(list.getEntries()));
        eventObserver.observe({ type: "event", durationThreshold: 16, buffered: true });
      } catch {}
    }
  }

  const rafTick = ts => {
    if (!rafState.active) return;
    if (rafState.lastTs > 0) {
      const gap = ts - rafState.lastTs;
      rafState.frames += 1;
      if (gap > rafState.maxGapMs) rafState.maxGapMs = gap;
      if (gap > 50) rafState.gt50ms += 1;
      if (gap > 33.3) rafState.gt33_3ms += 1;
      if (gap > 16.7) rafState.gt16_7ms += 1;
    }
    rafState.lastTs = ts;
    rafState.id = requestAnimationFrame(rafTick);
  };

  let eventSeq = 0;
  let paintGeneration = 0;
  let paintPending = false;
  const flushScheduledPaint = () => {
    const gen = paintGeneration;
    afterPaint({ record: false }).then(
      () => {
        if (paintGeneration !== gen) {
          flushScheduledPaint();
          return;
        }
        api.touchPaint();
        paintPending = false;
      },
      () => {
        paintPending = false;
      }
    );
  };

  const api = {
    installed: true,
    lastPaintedTs: performance.now(),
    lastEventTs: performance.now(),
    get eventSeq() {
      return eventSeq;
    },
    get paintPending() {
      return paintPending;
    },
    afterPaint,
    touchPaint() {
      const now = performance.now();
      eventSeq += 1;
      api.lastPaintedTs = now;
      api.lastEventTs = now;
      return now;
    },
    schedulePaint() {
      api.touchActivity();
      if (typeof requestAnimationFrame !== "function") {
        return api.touchPaint();
      }
      paintGeneration += 1;
      if (!paintPending) {
        paintPending = true;
        flushScheduledPaint();
      }
      return api.lastEventTs;
    },
    touchActivity() {
      const now = performance.now();
      eventSeq += 1;
      api.lastEventTs = now;
      return now;
    },
    markStart(name = "sc2:start") {
      performance.mark(name);
    },
    markEnd(name = "sc2:end") {
      performance.mark(name);
    },
    startRaf() {
      Object.assign(rafState, { active: true, lastTs: 0, gt16_7ms: 0, gt33_3ms: 0, gt50ms: 0, frames: 0, maxGapMs: 0 });
      rafState.id = requestAnimationFrame(rafTick);
    },
    stopRaf() {
      rafState.active = false;
      if (rafState.id) cancelAnimationFrame(rafState.id);
      rafState.id = 0;
      return {
        frames: rafState.frames,
        gt16_7ms: rafState.gt16_7ms,
        gt33_3ms: rafState.gt33_3ms,
        gt50ms: rafState.gt50ms,
        maxGapMs: Number(rafState.maxGapMs.toFixed(2))
      };
    },
    beginWindow({ trackRaf = false } = {}) {
      flushObservers();
      const state = { loafIdx: loafs.length, eventIdx: events.length, startTs: performance.now(), trackRaf };
      if (trackRaf) api.startRaf();
      return state;
    },
    endWindow(win) {
      const endTs = performance.now();
      const raf = win?.trackRaf ? api.stopRaf() : null;
      flushObservers();
      const startTs = win?.startTs ?? 0;
      const inRange = entry => entry.startTime >= startTs && entry.startTime <= endTs;
      const winLoafs = loafs.slice(win?.loafIdx ?? 0).filter(inRange);
      const winEvents = events.slice(win?.eventIdx ?? 0).filter(inRange);
      const loafBlockingMs = winLoafs.reduce((s, e) => s + (e.blockingDuration ?? 0), 0);
      const loafFslMs = winLoafs.reduce(
        (s, e) => s + (e.scripts ?? []).reduce((a, sc) => a + (sc.forcedStyleAndLayoutDuration ?? 0), 0),
        0
      );
      return {
        elapsedMs: endTs - (win?.startTs ?? 0),
        lastPaintedTs: api.lastPaintedTs,
        loafCount: winLoafs.length,
        loafMaxMs: winLoafs.reduce((m, e) => Math.max(m, e.duration ?? 0), 0),
        loafBlockingMs,
        loafFslMs,
        loafs: winLoafs,
        eventCount: winEvents.length,
        eventMaxMs: winEvents.reduce((m, e) => Math.max(m, e.duration ?? 0), 0),
        events: winEvents,
        raf
      };
    }
  };

  globalThis.__sc2Bench = api;
  return api;
}

/** Resolve an element's viewport center coordinates outside the timed window. */
export async function resolveBoxCenter(locator) {
  const box = await locator.boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) {
    throw new Error("resolveBoxCenter: target element has empty bounding box.");
  }
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
}

/** Dispatch a trusted mouse click on pre-resolved viewport coordinates. */
export async function trustedClick(page, coords) {
  await page.mouse.click(coords.x, coords.y);
}

/** Dispatch a trusted mouse click directly via CDP Input.dispatchMouseEvent. */
export async function trustedCdpClick(cdp, coords) {
  const base = { x: coords.x, y: coords.y, button: "left", clickCount: 1 };
  await cdp.send("Input.dispatchMouseEvent", { ...base, type: "mousePressed" });
  await cdp.send("Input.dispatchMouseEvent", { ...base, type: "mouseReleased" });
}

/** Dispatch a trusted key press. */
export async function trustedKeyPress(page, key) {
  await page.keyboard.press(key);
}

/** Dispatch trusted keyboard typing. */
export async function trustedType(page, text, { delay = 0 } = {}) {
  await page.keyboard.type(text, { delay });
}

/** Dispatch a trusted pointer drag from `from` to `to`. */
export async function trustedMouseDrag(page, from, to, { steps = 10 } = {}) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

/** Wait for Blink Style -> Layout -> Paint -> Commit in the browser page. */
export async function afterPaintInPage(page) {
  await page.evaluate(() => globalThis.__sc2Bench?.afterPaint?.());
}

/** Create and initialize a CDP session for metrics, GC, throttling, and tracing. */
export async function createCdpSession(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("HeapProfiler.enable");
  return {
    cdp,
    async collectGarbage() {
      await cdp.send("HeapProfiler.collectGarbage");
    },
    async snapshotMetrics({ gc = false } = {}) {
      if (gc) await cdp.send("HeapProfiler.collectGarbage");
      const { metrics } = await cdp.send("Performance.getMetrics");
      const byName = Object.fromEntries(metrics.map(m => [m.name, m.value]));
      return {
        scriptMs: (byName.ScriptDuration ?? 0) * 1000,
        recalcStyleMs: (byName.RecalcStyleDuration ?? 0) * 1000,
        layoutMs: (byName.LayoutDuration ?? 0) * 1000,
        nodes: byName.Nodes ?? 0,
        jsHeapUsedBytes: byName.JSHeapUsedSize ?? 0
      };
    },
    async setCpuThrottling(rate = 1) {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate });
    },
    async setNetworkConditions({ offline = false, latency = 0, downloadThroughput = -1, uploadThroughput = -1 } = {}) {
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline,
        latency,
        downloadThroughput,
        uploadThroughput
      });
    },
    async setCacheDisabled(disabled = true) {
      await cdp.send("Network.enable");
      await cdp.send("Network.setCacheDisabled", { cacheDisabled: disabled });
    },
    async detach() {
      try {
        await cdp.detach();
      } catch {}
    }
  };
}

export function diffCdpMetrics(before, after) {
  return {
    scriptMs: Math.max(0, (after?.scriptMs ?? 0) - (before?.scriptMs ?? 0)),
    recalcStyleMs: Math.max(0, (after?.recalcStyleMs ?? 0) - (before?.recalcStyleMs ?? 0)),
    layoutMs: Math.max(0, (after?.layoutMs ?? 0) - (before?.layoutMs ?? 0)),
    nodes: after?.nodes ?? 0,
    jsHeapUsedBytes: after?.jsHeapUsedBytes ?? 0
  };
}

/** Run an isolated single-iteration Chrome Trace pass (`ReturnAsStream` + `IO.read`). */
export async function runWithTrace(cdpSession, categories, fn) {
  const cdp = cdpSession.cdp ?? cdpSession;
  const donePromise = new Promise(resolve => {
    const handler = params => {
      cdp.off("Tracing.tracingComplete", handler);
      resolve(params);
    };
    cdp.on("Tracing.tracingComplete", handler);
  });

  await cdp.send("Tracing.start", {
    traceConfig: {
      includedCategories: String(categories)
        .split(",")
        .map(s => s.trim())
        .filter(Boolean),
      recordMode: "recordUntilFull"
    },
    transferMode: "ReturnAsStream"
  });

  try {
    await fn();
  } finally {
    await cdp.send("Tracing.end");
  }

  const completed = await donePromise;
  const streamHandle = completed?.stream ?? null;
  if (!streamHandle) return [];

  let raw = "";
  try {
    while (true) {
      const chunk = await cdp.send("IO.read", { handle: streamHandle, size: 1024 * 1024 });
      raw += chunk.base64Encoded ? Buffer.from(chunk.data, "base64").toString("utf8") : chunk.data;
      if (chunk.eof) break;
    }
  } finally {
    await cdp.send("IO.close", { handle: streamHandle }).catch(() => {});
  }
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : (parsed.traceEvents ?? []);
}

export function isRepoModuleUrl(url, modulePrefix = "/module/") {
  if (!url || typeof url !== "string") return false;
  return url.includes(modulePrefix) || /\/spycraft2\.mjs(?:$|\?)/.test(url);
}

/**
 * Post-process Chrome Trace events strictly between `performance.mark("sc2:start")`
 * and `performance.mark("sc2:end")` into phase totals and a deterministic FSL table.
 */
export function parseTraceResults(
  traceEvents = [],
  { startMark = "sc2:start", endMark = "sc2:end", modulePrefix = "/module/", includeGpu = false } = {}
) {
  const events = Array.isArray(traceEvents) ? traceEvents : (traceEvents?.traceEvents ?? []);
  const startMarks = events.filter(e => e?.name === startMark && Number.isFinite(e?.ts));
  const endMarks = events.filter(e => e?.name === endMark && Number.isFinite(e?.ts));

  let startTs = -Infinity;
  let endTs = Infinity;
  let sliced = false;
  if (startMarks.length && endMarks.length) {
    const lastEnd = endMarks[endMarks.length - 1];
    const matchingStart = [...startMarks].reverse().find(s => s.ts <= lastEnd.ts);
    if (matchingStart) {
      startTs = matchingStart.ts;
      endTs = lastEnd.ts;
      sliced = true;
    }
  }

  const phaseMs = Object.fromEntries(TRACE_PHASES.map(p => [p, 0]));
  const gpuPhaseMs = includeGpu ? Object.fromEntries(GPU_TRACE_EVENTS.map(p => [p, 0])) : null;
  const fslBuckets = new Map();
  let totalFslCount = 0;
  let totalFslMs = 0;
  let moduleFslCount = 0;
  let moduleFslMs = 0;

  for (const ev of events) {
    if (!ev || !Number.isFinite(ev.ts)) continue;
    const durUs = Number.isFinite(ev.dur) ? ev.dur : 0;
    const evEnd = ev.ts + durUs;
    if (sliced && (evEnd < startTs || ev.ts > endTs)) continue;

    if (Object.hasOwn(phaseMs, ev.name) && durUs > 0) {
      phaseMs[ev.name] += durUs / 1000;
    }
    if (gpuPhaseMs && Object.hasOwn(gpuPhaseMs, ev.name) && durUs > 0) {
      gpuPhaseMs[ev.name] += durUs / 1000;
    }

    if ((ev.name === "UpdateLayoutTree" || ev.name === "Layout") && ev.args?.beginData?.stackTrace?.length > 0) {
      const ms = durUs / 1000;
      totalFslCount += 1;
      totalFslMs += ms;
      const top = ev.args.beginData.stackTrace[0];
      if (isRepoModuleUrl(top?.url, modulePrefix)) {
        moduleFslCount += 1;
        moduleFslMs += ms;
        const key = `${top.url}:${top.lineNumber ?? 0}:${top.columnNumber ?? 0}:${top.functionName || "(anonymous)"}`;
        const entry = fslBuckets.get(key) ?? {
          url: top.url,
          functionName: top.functionName || "(anonymous)",
          lineNumber: top.lineNumber ?? 0,
          columnNumber: top.columnNumber ?? 0,
          phase: ev.name,
          count: 0,
          totalMs: 0
        };
        entry.count += 1;
        entry.totalMs += ms;
        fslBuckets.set(key, entry);
      }
    }
  }

  for (const k of Object.keys(phaseMs)) phaseMs[k] = Number(phaseMs[k].toFixed(3));
  if (gpuPhaseMs) for (const k of Object.keys(gpuPhaseMs)) gpuPhaseMs[k] = Number(gpuPhaseMs[k].toFixed(3));

  const topFslFrames = [...fslBuckets.values()]
    .map(f => ({ ...f, totalMs: Number(f.totalMs.toFixed(3)) }))
    .sort((a, b) => b.count - a.count || b.totalMs - a.totalMs);

  return {
    sliced,
    windowMs: sliced ? Number(((endTs - startTs) / 1000).toFixed(3)) : null,
    phaseMs,
    ...(gpuPhaseMs ? { gpuPhaseMs } : {}),
    fsl: {
      moduleCount: moduleFslCount,
      moduleMs: Number(moduleFslMs.toFixed(3)),
      totalCount: totalFslCount,
      totalMs: Number(totalFslMs.toFixed(3)),
      topFrames: topFslFrames
    }
  };
}

/** Validate `--case` filter entries against a suite's supported scenario IDs. */
export function validateCaseFilter(caseFilter, validIds, suiteLabel = "benchmark") {
  if (!caseFilter || !caseFilter.length) return null;
  const validSet = new Set(validIds);
  const unknown = caseFilter.filter(id => !validSet.has(id));
  if (unknown.length) {
    throw new Error(`Unknown ${suiteLabel} case ID(s): ${unknown.join(", ")}. Valid: ${validIds.join(", ")}`);
  }
  return caseFilter;
}
