/**
 * Mode B2 (Automated Local Foundry v14) Benchmark Suite — Scenarios 1–5.
 * Uses headless Chromium with core.noCanvas = true, Socket.IO v4 packet inspection,
 * lastPaintedTs - startTs settle barriers, and local-only spycraft2-bench-probe telemetry.
 */
import { createHash } from "node:crypto";
import { chromium } from "@playwright/test";

import { summarizeSamples } from "../../bench/lib/stats.mjs";
import {
  createFoundryClientContext,
  DEFAULT_WORLD_ID,
  ensureFoundryLicense,
  joinWorldAsUser,
  launchChromiumForFoundry,
  restoreWorldSnapshot,
  stageBenchProbe,
  stageSystem,
  startFoundryServer
} from "../foundry-harness.mjs";
import {
  afterPaintInPage,
  parseTraceResults,
  resolveBoxCenter,
  runWithTrace,
  TRACE_CATEGORIES_B1,
  trustedClick,
  trustedType,
  validateCaseFilter
} from "../metrics.mjs";
import { attachSocketInspector, captureSettleAnchor, waitForSettle } from "../socket-inspector.mjs";

export const B2_CASE_IDS = [
  "b2/world-load",
  "b2/agent-sheet",
  "b2/roll-damage",
  "b2/combat-gc",
  "b2/compendium-browser"
];

const hashText = text => createHash("sha256").update(String(text)).digest("hex").slice(0, 24);
const medianOf = values => (values.length ? summarizeSamples(values).median : 0);

function summarizeTimingList(values) {
  return summarizeSamples(values.length ? values : [0]);
}

async function readProbeSnapshot(page) {
  return page.evaluate(() => globalThis.__SC2_BENCH__?.getStats?.() ?? null);
}

async function resetProbeCounters(page) {
  await page.evaluate(() => globalThis.__SC2_BENCH__?.resetStats?.());
}

/** Verify an attached --foundry-url instance targets the seeded disposable world unless mutated explicitly. */
export function assertSeededTargetWorld(
  targetInfo,
  { expectedWorldId = DEFAULT_WORLD_ID, allowMutation = false } = {}
) {
  const worldId = targetInfo?.worldId ?? null;
  if (!targetInfo?.seeded && !allowMutation) {
    throw new Error(
      `Refusing destructive B2 mutations against world "${worldId}" via --foundry-url (expected seeded "${expectedWorldId}" benchmark world). Pass --allow-mutation to override.`
    );
  }
  return targetInfo;
}

const DLG_SEL = ".sc2-dialog, dialog.application[open], dialog[open], .dialog";

async function browserNow(page) {
  return page.evaluate(() => performance.now());
}

async function markPrevDialogs(page) {
  await page.evaluate(sel => {
    for (const el of document.querySelectorAll("[data-b2-active-dialog]")) el.removeAttribute("data-b2-active-dialog");
    globalThis.__b2PrevDialogs = new Set(document.querySelectorAll(sel));
  }, DLG_SEL);
}

function waitForNewDialog(page, timeout) {
  return page.waitForFunction(
    sel => {
      const prev = globalThis.__b2PrevDialogs ?? new Set();
      const el = [...document.querySelectorAll(sel)].find(d => !prev.has(d) && d.offsetParent !== null);
      if (!el) return false;
      el.setAttribute("data-b2-active-dialog", "1");
      return true;
    },
    DLG_SEL,
    { timeout }
  );
}

async function resetPair(a, b, drainOpts) {
  await resetProbeCounters(a.page);
  await resetProbeCounters(b.page);
  await a.inspector.drainAndReset(drainOpts);
  await b.inspector.drainAndReset(drainOpts);
}

function settlePair(a, b, aAnchor, bAnchor, opts = {}) {
  return Promise.all([
    waitForSettle(a.page, a.inspector, { anchor: aAnchor, requireActivity: true, ...opts }),
    waitForSettle(b.page, b.inspector, { anchor: bAnchor, requireActivity: true, ...opts })
  ]);
}

async function runWorldLoadCell({ foundryAppPath, dataDir, worldId, mode, latencyMs, throttle, captureTrace = false }) {
  await restoreWorldSnapshot(dataDir, worldId);
  const server = await startFoundryServer({ foundryAppPath, dataDir, worldId });
  let browser = null;

  try {
    browser = await launchChromiumForFoundry(chromium, { headed: false, gpu: false });
    const chromiumVersion = browser.version();
    const { context, page, cdp } = await createFoundryClientContext(browser, {
      baseUrl: server.url,
      noCanvas: true,
      disableCache: true,
      latencyMs
    });
    await cdp.setCpuThrottling(throttle);
    const inspector = await attachSocketInspector(cdp.cdp, page);

    if (captureTrace) {
      await context.addInitScript(() => {
        if (globalThis.location?.pathname === "/game") {
          performance.mark("sc2:start");
        }
      });
      await cdp.collectGarbage();
      const traceSummary = parseTraceResults(
        await runWithTrace(cdp, TRACE_CATEGORIES_B1, async () => {
          await joinWorldAsUser(page, { baseUrl: server.url, username: "GC" });
          await waitForSettle(page, inspector, { startTs: 0, quietMs: 100, timeoutMs: 60000 });
          await page.evaluate(() => {
            if (!performance.getEntriesByName("sc2:start", "mark").length) {
              performance.mark("sc2:start");
            }
            performance.mark("sc2:end");
          });
        })
      );
      await context.close();
      return { chromium: chromiumVersion, trace: traceSummary };
    }

    // Track HTTP resource load counts & bytes strictly for /game navigation (excluding /join and Socket.IO).
    const httpMetrics = { requests: 0, encodedBytes: 0 };
    const gameRequestIds = new Set();
    let trackingGameLoad = false;
    const onReqForHttp = ({ requestId, request }) => {
      const url = request?.url ?? "";
      if (url.includes("/socket.io/") || url.startsWith("data:") || url.startsWith("blob:")) return;
      try {
        const pathname = new URL(url, server.url).pathname;
        if (pathname === "/game") trackingGameLoad = true;
        if (!trackingGameLoad || pathname === "/join") return;
        gameRequestIds.add(requestId);
        httpMetrics.requests += 1;
      } catch {
        // ignore malformed request URLs
      }
    };
    const onFinishedForHttp = ev => {
      if (!gameRequestIds.has(ev.requestId)) return;
      gameRequestIds.delete(ev.requestId);
      httpMetrics.encodedBytes += ev.encodedDataLength ?? 0;
    };
    cdp.cdp.on("Network.requestWillBeSent", onReqForHttp);
    cdp.cdp.on("Network.loadingFinished", onFinishedForHttp);

    await cdp.collectGarbage();
    await joinWorldAsUser(page, { baseUrl: server.url, username: "GC" });
    const settled = await waitForSettle(page, inspector, { startTs: 0, quietMs: 100, timeoutMs: 60000 });

    const afterCdp = await cdp.snapshotMetrics({ gc: true });
    const probe = await readProbeSnapshot(page);

    const navTiming = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const chatItems = document.querySelectorAll("#chat-log li.chat-message, .chat-log li.chat-message").length;
      return {
        domContentLoadedMs: nav?.domContentLoadedEventEnd ?? 0,
        loadEventEndMs: nav?.loadEventEnd ?? 0,
        renderedChatCards: chatItems,
        totalChatMessages: globalThis.game?.messages?.size ?? 0
      };
    });

    const loadSocket = inspector.snapshot();
    trackingGameLoad = false;
    cdp.cdp.off("Network.requestWillBeSent", onReqForHttp);
    cdp.cdp.off("Network.loadingFinished", onFinishedForHttp);

    // ChatLog scroll-up renderBatch measurement for older persisted cards.
    await inspector.drainAndReset();
    await resetProbeCounters(page);
    const scrollStartTs = await browserNow(page);
    await page.evaluate(async () => {
      const chatLog = globalThis.ui?.chat;
      const ol = document.querySelector("#chat-log, .chat-log");
      if (ol) {
        ol.scrollTop = 0;
        ol.dispatchEvent(new Event("scroll", { bubbles: true }));
      }
      if (typeof chatLog?.renderBatch === "function") {
        await chatLog.renderBatch(50);
      }
      await globalThis.__sc2Bench?.afterPaint?.();
    });
    const scrollSettled = await waitForSettle(page, inspector, { startTs: scrollStartTs, quietMs: 100 });
    const renderedAfterScroll = await page.evaluate(
      () => document.querySelectorAll("#chat-log li.chat-message, .chat-log li.chat-message").length
    );

    const loadMs = settled.elapsedMs;
    const cell = {
      mode,
      latencyMs,
      settleMs: Number(loadMs.toFixed(2)),
      scrollRenderBatchMs: Number(scrollSettled.elapsedMs.toFixed(2)),
      httpRequests: httpMetrics.requests,
      httpEncodedBytes: httpMetrics.encodedBytes,
      navTiming,
      renderedAfterScroll,
      lifecycleMs: probe?.lifecycleMs ?? {},
      hooks: probe?.hooks ?? {},
      probe: {
        prepareDataCount: probe?.prepareDataCount ?? 0,
        prepareDataMs: Number((probe?.prepareDataMs ?? 0).toFixed(2)),
        enrichCalls: probe?.enrichCalls ?? 0,
        enrichMs: Number((probe?.enrichMs ?? 0).toFixed(2))
      },
      cdp: afterCdp,
      socket: loadSocket,
      scrollSocket: inspector.snapshot()
    };

    await context.close();
    return { chromium: chromiumVersion, cell, loadMs, scrollMs: scrollSettled.elapsedMs };
  } finally {
    if (browser) await browser.close().catch(() => {});
    await server.stop().catch(() => {});
  }
}

/**
 * Scenario 1: World Load & ChatLog Hydration (cold context, cache disabled, 2x2 matrix:
 * dev vs bundle x 0ms vs 80ms HTTP RTT + scroll-up renderBatch).
 */
export async function runWorldLoadScenario({
  repoRoot,
  foundryAppPath,
  dataDir,
  worldId = DEFAULT_WORLD_ID,
  bundleFilter = null,
  latencyFilter = null,
  throttle = 1,
  trace = false
}) {
  const modes = bundleFilter ? [bundleFilter] : ["dev", "bundle"];
  const latencies = latencyFilter !== null ? [latencyFilter] : [0, 80];

  const matrix = {};
  const allLoadTimes = [];
  const allScrollTimes = [];
  let representativeTrace = null;
  let chromiumVersion = null;
  let lastStagedMode = null;

  for (const mode of modes) {
    await stageSystem({ repoRoot, dataDir, mode });
    await stageBenchProbe({ repoRoot, dataDir });
    lastStagedMode = mode;

    for (const latencyMs of latencies) {
      const key = `${mode}-${latencyMs}ms`;
      const res = await runWorldLoadCell({
        foundryAppPath,
        dataDir,
        worldId,
        mode,
        latencyMs,
        throttle,
        captureTrace: false
      });
      chromiumVersion ??= res.chromium;
      matrix[key] = res.cell;
      allLoadTimes.push(res.loadMs);
      allScrollTimes.push(res.scrollMs);
    }
  }

  // Separate-pass --trace on a fresh restored snapshot so timing matrix cells stay completely untraced.
  if (trace) {
    const traceMode = modes[0];
    if (lastStagedMode !== traceMode) {
      await stageSystem({ repoRoot, dataDir, mode: traceMode });
      await stageBenchProbe({ repoRoot, dataDir });
      lastStagedMode = traceMode;
    }
    const traceRes = await runWorldLoadCell({
      foundryAppPath,
      dataDir,
      worldId,
      mode: traceMode,
      latencyMs: latencies[0],
      throttle,
      captureTrace: true
    });
    representativeTrace = traceRes.trace;
  }

  // Leave system staged as dev cleanly for Scenarios 2-5.
  if (modes.includes("dev") && lastStagedMode !== "dev") {
    await stageSystem({ repoRoot, dataDir, mode: "dev" });
    await stageBenchProbe({ repoRoot, dataDir });
  }

  const repCell = Object.values(matrix)[0] ?? null;

  return {
    chromium: chromiumVersion,
    regime: "cold",
    matrixAggregate: modes.length * latencies.length > 1,
    samples: { forks: 1, perFork: allLoadTimes.length, batchSize: 1, unit: "ms", rawByFork: [allLoadTimes] },
    timing: summarizeTimingList(allLoadTimes),
    ...(repCell?.cdp ? { dom: { nodes: repCell.cdp.nodes }, cdp: repCell.cdp } : {}),
    ...(repCell?.socket ? { socket: repCell.socket } : {}),
    ...(repCell?.probe ? { probe: repCell.probe } : {}),
    scrollRenderBatchTiming: summarizeTimingList(allScrollTimes),
    matrix,
    ...(representativeTrace ? { trace: representativeTrace } : {}),
    checksum: hashText(
      JSON.stringify(
        Object.entries(matrix).map(([k, v]) => [
          k,
          v.navTiming.totalChatMessages,
          v.renderedAfterScroll >= v.navTiming.renderedChatCards
        ])
      )
    )
  };
}

/** Scenario 2: Heavy Agent Sheet Lifecycle (cold open, warm open, tabs, field edit, Play/Edit toggle, partial render). */
export async function runAgentSheetScenario(page, cdp, inspector, { iters = 5, trace = false } = {}) {
  await resetProbeCounters(page);
  await inspector.drainAndReset();
  const coldAnchor = await captureSettleAnchor(page, inspector);
  await page.evaluate(async () => {
    const actor = globalThis.game.actors.find(a => a.type === "agent");
    if (!actor) throw new Error("No agent actor found for b2/agent-sheet");
    globalThis.__b2SheetActor = actor;
    await actor.sheet.render({ force: true });
    await globalThis.__sc2Bench?.afterPaint?.();
  });
  const coldSettle = await waitForSettle(page, inspector, { anchor: coldAnchor, requireActivity: true });
  const coldProbe = await readProbeSnapshot(page);

  // Warm reopen iterations
  const warmTimes = [];
  const tabSwitchTimes = [];
  const partialDiffs = [];
  const origXp = await page.evaluate(() => globalThis.__b2SheetActor?.system?.xp ?? null);
  let mutatedXp = false;
  let traceSummary = null;

  try {
    for (let i = 0; i < iters; i++) {
      await page.evaluate(async () => {
        if (globalThis.__b2SheetActor.sheet.rendered) await globalThis.__b2SheetActor.sheet.close();
        if ("_editMode" in globalThis.__b2SheetActor.sheet) globalThis.__b2SheetActor.sheet._editMode = false;
        await globalThis.__sc2Bench?.afterPaint?.();
      });
      await cdp.collectGarbage();
      await resetProbeCounters(page);
      await inspector.drainAndReset();

      const reopenAnchor = await captureSettleAnchor(page, inspector);
      await page.evaluate(async () => {
        globalThis.__sc2Bench.markStart("sc2:start");
        await globalThis.__b2SheetActor.sheet.render({ force: true });
        await globalThis.__sc2Bench?.afterPaint?.();
        globalThis.__sc2Bench.markEnd("sc2:end");
      });
      const reopen = await waitForSettle(page, inspector, { anchor: reopenAnchor, requireActivity: true });
      warmTimes.push(reopen.elapsedMs);

      // Switch through visible sheet-scoped tabs (excluding sidebar tabs) and time the sweep.
      const sheetTabSweep = await page.evaluate(() => {
        const sheetEl = globalThis.__b2SheetActor?.sheet?.element;
        const rootSelector = sheetEl?.id
          ? `#${CSS.escape(sheetEl.id)}`
          : ".application.sheet.actor, .application.agent, .window-app.sheet.actor";
        const tabs = [...document.querySelectorAll(`${rootSelector} nav.tabs [data-tab]`)]
          .filter(el => el.offsetParent !== null)
          .map(el => el.getAttribute("data-tab"));
        return { rootSelector, tabs };
      });
      const tabSweepStart = await browserNow(page);
      for (const tab of sheetTabSweep.tabs) {
        const loc = page.locator(`${sheetTabSweep.rootSelector} nav.tabs [data-tab="${tab}"]`).first();
        const box = await resolveBoxCenter(loc).catch(() => null);
        if (box) {
          await trustedClick(page, box);
          await afterPaintInPage(page);
        }
      }
      if (sheetTabSweep.tabs.length > 0) {
        tabSwitchTimes.push(Math.max(0, (await browserNow(page)) - tabSweepStart));
      }

      // Play <-> Edit toggle + single field DB edit roundtrip on first iteration.
      if (i === 0) {
        const modeBtn = page.locator(`${sheetTabSweep.rootSelector} button[data-action="toggleEditMode"]`).first();
        const modeCoords = await resolveBoxCenter(modeBtn).catch(() => null);
        if (modeCoords) {
          await trustedClick(page, modeCoords);
          await afterPaintInPage(page);
        }

        const xpInput = page
          .locator(`${sheetTabSweep.rootSelector} input[name="system.xp"], .application input[name="system.xp"]`)
          .first();
        if ((await xpInput.count()) > 0) {
          const nextXp = Number(origXp ?? 200000) + 1;
          await xpInput.fill(String(nextXp));
          await inspector.drainAndReset();
          await resetProbeCounters(page);
          const editAnchor = await captureSettleAnchor(page, inspector);
          await xpInput.press("Tab");
          const editSettle = await waitForSettle(page, inspector, { anchor: editAnchor, requireActivity: true });
          mutatedXp = true;
          const editProbe = await readProbeSnapshot(page);
          partialDiffs.push({
            singleFieldEditMs: Number(editSettle.elapsedMs.toFixed(2)),
            prepareDataCalls: editProbe?.prepareDataCount ?? 0,
            enrichCalls: editProbe?.enrichCalls ?? 0,
            socketBytes: inspector.snapshot().totalBytes
          });
        }

        // Direct probe: full render(false) vs partial render({ parts: ["play"] }).
        await resetProbeCounters(page);
        const tFull = await page.evaluate(async () => {
          const t0 = performance.now();
          await globalThis.__b2SheetActor.sheet.render(false);
          await globalThis.__sc2Bench?.afterPaint?.();
          return performance.now() - t0;
        });
        const fullRenderProbe = await readProbeSnapshot(page);

        await resetProbeCounters(page);
        const tPart = await page.evaluate(async () => {
          const t0 = performance.now();
          await globalThis.__b2SheetActor.sheet.render({ parts: ["play"] });
          await globalThis.__sc2Bench?.afterPaint?.();
          return performance.now() - t0;
        });
        const partRenderProbe = await readProbeSnapshot(page);
        partialDiffs.push({
          fullRenderMs: Number(tFull.toFixed(2)),
          partialPlayRenderMs: Number(tPart.toFixed(2)),
          fullRenderCalls: fullRenderProbe?.appPhases?._renderHTML?.calls ?? 0,
          partialRenderCalls: partRenderProbe?.appPhases?._renderHTML?.calls ?? 0
        });
      }
    }

    if (trace) {
      traceSummary = parseTraceResults(
        await runWithTrace(cdp, TRACE_CATEGORIES_B1, async () => {
          await page.evaluate(async () => {
            if (globalThis.__b2SheetActor.sheet.rendered) await globalThis.__b2SheetActor.sheet.close();
            globalThis.__sc2Bench.markStart("sc2:start");
            await globalThis.__b2SheetActor.sheet.render({ force: true });
            await globalThis.__sc2Bench?.afterPaint?.();
            globalThis.__sc2Bench.markEnd("sc2:end");
          });
        })
      );
    }
  } finally {
    if (mutatedXp && origXp !== null) {
      await page.evaluate(xp => globalThis.__b2SheetActor?.update?.({ "system.xp": xp }), origXp).catch(() => {});
    }
    await page
      .evaluate(async () => {
        if (globalThis.__b2SheetActor?.sheet?.rendered) await globalThis.__b2SheetActor.sheet.close();
      })
      .catch(() => {});
  }

  return {
    regime: "warm",
    coldOpenMs: Number(coldSettle.elapsedMs.toFixed(2)),
    coldCalls: {
      appRenderCalls: coldProbe?.appRenderCalls ?? 0,
      prepareDataCount: coldProbe?.prepareDataCount ?? 0,
      enrichCalls: coldProbe?.enrichCalls ?? 0
    },
    samples: { forks: 1, perFork: warmTimes.length, batchSize: 1, unit: "ms", rawByFork: [warmTimes] },
    timing: summarizeTimingList(warmTimes),
    medianTabSwitchMs: Number(medianOf(tabSwitchTimes).toFixed(2)),
    probes: partialDiffs,
    ...(traceSummary ? { trace: traceSummary } : {}),
    checksum: hashText(JSON.stringify({ tabs: true, hasPartials: partialDiffs.length > 0 }))
  };
}

/** Scenario 3: End-to-End Roll & Damage Workflow (items vs gm lockMode, deterministic RNG). */
export async function runRollAndDamageScenario({ gcClient, playerClient, iters = 3 }) {
  const resultsByLockMode = {};
  const allSamples = [];

  const origState = await gcClient.page.evaluate(() => {
    const npc = globalThis.game?.actors?.find(a => a.type === "npc");
    const combat = globalThis.game?.combat ?? globalThis.game?.combats?.contents?.[0];
    return {
      lockMode: globalThis.game?.settings?.get?.("spycraft2", "lockMode") ?? "items",
      npcId: npc?.id ?? null,
      npcOwnershipDefault: npc?.ownership?.default ?? 0,
      npcVitality: npc?.system?.vitality?.value ?? null,
      npcWounds: npc?.system?.wounds?.value ?? null,
      combatRound: combat?.round ?? null,
      combatTurn: combat?.turn ?? null
    };
  });
  await gcClient.page.evaluate(async () => {
    const npc = globalThis.game.actors.find(a => a.type === "npc");
    if (npc && (npc.ownership?.default ?? 0) < 2) {
      await npc.update({ "ownership.default": 2 });
    }
  });

  try {
    for (const lockMode of ["items", "gm"]) {
      await gcClient.page.evaluate(async mode => {
        await globalThis.game.settings.set("spycraft2", "lockMode", mode);
      }, lockMode);
      await waitForSettle(gcClient.page, gcClient.inspector, {
        startTs: await browserNow(gcClient.page),
        quietMs: 100
      });
      await waitForSettle(playerClient.page, playerClient.inspector, {
        startTs: await browserNow(playerClient.page),
        quietMs: 100
      });

      const runTimes = [];
      const perIterSocket = [];

      for (let i = 0; i < iters; i++) {
        await gcClient.cdp.collectGarbage();
        await playerClient.cdp.collectGarbage();

        // Ensure Player1's agent is active turn with fresh half actions in combat.
        await gcClient.page.evaluate(async () => {
          const combat = globalThis.game.combat ?? globalThis.game.combats?.contents?.[0];
          if (!combat) return;
          if (!combat.active && typeof combat.activate === "function") await combat.activate();
          const playerActor =
            globalThis.game.actors.find(a => a.name === "Bench Agent 1") ??
            globalThis.game.actors.find(a => a.type === "agent");
          const targetTurn = combat.turns?.findIndex(t => t.actor?.id === playerActor?.id);
          if (targetTurn >= 0) {
            await combat.update({ turn: targetTurn });
            const comb = combat.turns[targetTurn];
            await comb.update({ "flags.spycraft2.actions": { round: combat.round, used: 0, sources: [] } });
          }
        });
        await waitForSettle(playerClient.page, playerClient.inspector, {
          startTs: await browserNow(playerClient.page),
          quietMs: 80
        });

        // Fix deterministic die roll (0.5 -> d20=11, mid-range hit, non-threat, non-error) on both clients.
        await playerClient.page.evaluate(() => globalThis.__SC2_BENCH__?.resetRng?.(0.5));
        await gcClient.page.evaluate(() => globalThis.__SC2_BENCH__?.resetRng?.(0.5));
        await resetPair(playerClient, gcClient, { timeoutMs: 15000 });

        // Open Player1's owned agent sheet and locate attack button outside timed window.
        await playerClient.page.evaluate(async () => {
          const actor =
            globalThis.game.user.character ?? globalThis.game.actors.find(a => a.isOwner && a.type === "agent");
          globalThis.__b2RollActor = actor;
          if (!actor.sheet.rendered) await actor.sheet.render({ force: true });
          await globalThis.__sc2Bench?.afterPaint?.();
        });

        let atkBtn = playerClient.page.locator('button[data-action="rollAttack"]:not([aria-disabled="true"])').first();
        if (!(await atkBtn.isVisible().catch(() => false))) {
          const gearTab = playerClient.page
            .locator('.application nav.tabs [data-tab="gear"], .window-app nav.tabs [data-tab="gear"]')
            .first();
          if ((await gearTab.count()) > 0) {
            await gearTab.click();
            await afterPaintInPage(playerClient.page);
          }
          atkBtn = playerClient.page.locator('button[data-action="rollAttack"]:not([aria-disabled="true"])').first();
        }
        if (!(await atkBtn.isVisible().catch(() => false))) {
          const diag = await playerClient.page.evaluate(() => {
            const comb = globalThis.__b2RollActor?.participatingCombat;
            return {
              user: globalThis.game?.user?.name,
              actorName: globalThis.__b2RollActor?.name,
              isOwner: globalThis.__b2RollActor?.isOwner,
              sheetRendered: globalThis.__b2RollActor?.sheet?.rendered,
              editMode: globalThis.__b2RollActor?.sheet?._editMode,
              tab: globalThis.__b2RollActor?.sheet?.tabGroups?.primary,
              combats: [...(globalThis.game?.combats ?? [])].length,
              combatRound: comb?.round,
              combatTurn: comb?.turn,
              combatantActor: comb?.combatant?.actor?.name,
              combatantActions: comb?.combatant?.flags?.spycraft2?.actions,
              buttons: [...document.querySelectorAll('button[data-action="rollAttack"]')].slice(0, 5).map(b => ({
                text: b.textContent.trim(),
                ariaDisabled: b.getAttribute("aria-disabled"),
                tip: b.getAttribute("data-tooltip"),
                visible: b.offsetParent !== null
              }))
            };
          });
          throw new Error(`No enabled rollAttack button visible on Player1 sheet: ${JSON.stringify(diag)}`);
        }
        await atkBtn.scrollIntoViewIfNeeded();
        await afterPaintInPage(playerClient.page);

        const atkCoords = await resolveBoxCenter(atkBtn);
        await markPrevDialogs(playerClient.page);
        const dlgOpenStartTs = await browserNow(playerClient.page);
        await trustedClick(playerClient.page, atkCoords);

        // Wait for the newly opened Attack Roll dialog & record pure dialog-open duration, then configure Guard target.
        await waitForNewDialog(playerClient.page, 10000);
        await afterPaintInPage(playerClient.page);
        const dlgOpenMs = Math.max(0, (await browserNow(playerClient.page)) - dlgOpenStartTs);

        await playerClient.page.evaluate(() => {
          const selects = [...document.querySelectorAll('[data-b2-active-dialog="1"] select[name*="target"]')];
          for (const sel of selects) {
            const npcOpt = [...sel.options].find(o => /Guard|NPC/i.test(o.textContent) && o.value);
            if (npcOpt) {
              sel.value = npcOpt.value;
              sel.dispatchEvent(new Event("change", { bubbles: true }));
            }
          }
        });

        const submitBtn = playerClient.page
          .locator(
            '[data-b2-active-dialog="1"] button[type="submit"], [data-b2-active-dialog="1"] button[data-action="ok"], [data-b2-active-dialog="1"] button.default'
          )
          .first();
        await submitBtn.scrollIntoViewIfNeeded();
        const submitCoords = await resolveBoxCenter(submitBtn);
        const playerAtkAnchor = await captureSettleAnchor(playerClient.page, playerClient.inspector);
        const gcAtkAnchor = await captureSettleAnchor(gcClient.page, gcClient.inspector);
        const gcChatBefore = await gcClient.page.evaluate(() => {
          const msgs = [...document.querySelectorAll(".chat-log li.chat-message, #chat-log li.chat-message")];
          return { count: msgs.length, lastId: msgs.at(-1)?.dataset?.messageId ?? null };
        });
        await trustedClick(playerClient.page, submitCoords);

        const [playerAtkSettle, gcAtkSettle] = await Promise.all([
          waitForSettle(playerClient.page, playerClient.inspector, {
            anchor: playerAtkAnchor,
            requireActivity: true,
            quietMs: 100,
            timeoutMs: 90000
          }),
          waitForSettle(gcClient.page, gcClient.inspector, {
            anchor: gcAtkAnchor,
            requireActivity: true,
            expectedCondition: ({ count, lastId }) => {
              const msgs = [...document.querySelectorAll(".chat-log li.chat-message, #chat-log li.chat-message")];
              const curLast = msgs.at(-1)?.dataset?.messageId ?? null;
              return msgs.length > count || (curLast !== null && curLast !== lastId);
            },
            expectedArgs: gcChatBefore,
            quietMs: 100,
            timeoutMs: 90000
          })
        ]);

        // Progress follow-up Confirm / Roll damage / Apply damage card steps cleanly, tracking clicked buttons per card.
        let followUpMs = 0;
        let followUpSteps = 0;
        const clickedButtons = [];
        for (let step = 0; step < 3; step++) {
          const nextButtonKey = await gcClient.page.evaluate(
            ({ stopBeforeId, alreadyClicked }) => {
              const seen = new Set(alreadyClicked);
              const msgs = [...document.querySelectorAll(".chat-log li.chat-message, #chat-log li.chat-message")];
              for (let m = msgs.length - 1; m >= Math.max(0, msgs.length - 4); m--) {
                const msgId = msgs[m].dataset?.messageId ?? String(m);
                if (stopBeforeId && msgId === stopBeforeId) break;
                for (const b of msgs[m].querySelectorAll(".spycraft2.roll-controls button")) {
                  if (b.disabled) continue;
                  const label = b.textContent.trim();
                  if (!/Resolve|Confirm|Roll damage|Apply damage/i.test(label)) continue;
                  const key = `${msgId}:${label}`;
                  if (!seen.has(key)) return key;
                }
              }
              return null;
            },
            { stopBeforeId: gcChatBefore.lastId, alreadyClicked: clickedButtons }
          );
          if (!nextButtonKey) break;
          clickedButtons.push(nextButtonKey);
          followUpSteps += 1;

          await markPrevDialogs(gcClient.page);
          const stepBtnGcAnchor = await captureSettleAnchor(gcClient.page, gcClient.inspector);
          const stepBtnPlAnchor = await captureSettleAnchor(playerClient.page, playerClient.inspector);
          await gcClient.page.evaluate(
            ({ stopBeforeId, targetKey }) => {
              const msgs = [...document.querySelectorAll(".chat-log li.chat-message, #chat-log li.chat-message")];
              for (let m = msgs.length - 1; m >= Math.max(0, msgs.length - 4); m--) {
                const msgId = msgs[m].dataset?.messageId ?? String(m);
                if (stopBeforeId && msgId === stopBeforeId) break;
                for (const b of msgs[m].querySelectorAll(".spycraft2.roll-controls button")) {
                  if (!b.disabled && `${msgId}:${b.textContent.trim()}` === targetKey) {
                    b.click();
                    return true;
                  }
                }
              }
              return false;
            },
            { stopBeforeId: gcChatBefore.lastId, targetKey: nextButtonKey }
          );

          const dialogOpened = await waitForNewDialog(gcClient.page, 600).then(
            () => true,
            () => false
          );

          if (dialogOpened) {
            await afterPaintInPage(gcClient.page);
            const followDlgOpenMs = Math.max(0, (await browserNow(gcClient.page)) - stepBtnGcAnchor.startTs);
            const followDlgBtn = gcClient.page
              .locator(
                '[data-b2-active-dialog="1"] button[type="submit"], [data-b2-active-dialog="1"] button[data-action="ok"], [data-b2-active-dialog="1"] button[data-action="yes"], [data-b2-active-dialog="1"] button.default'
              )
              .first();
            const hasSubmit = (await followDlgBtn.count()) > 0;
            const dlgSubmitGcAnchor = await captureSettleAnchor(gcClient.page, gcClient.inspector);
            const dlgSubmitPlAnchor = await captureSettleAnchor(playerClient.page, playerClient.inspector);
            if (hasSubmit) {
              await followDlgBtn.scrollIntoViewIfNeeded().catch(() => {});
              await followDlgBtn.click();
            }
            const [gcStepSettle, playerStepSettle] = await settlePair(
              gcClient,
              playerClient,
              dlgSubmitGcAnchor,
              dlgSubmitPlAnchor,
              { requireActivity: hasSubmit, quietMs: 100, timeoutMs: 90000 }
            );
            followUpMs += followDlgOpenMs + Math.max(gcStepSettle.elapsedMs, playerStepSettle.elapsedMs);
          } else {
            const [gcStepSettle, playerStepSettle] = await settlePair(
              gcClient,
              playerClient,
              stepBtnGcAnchor,
              stepBtnPlAnchor,
              { quietMs: 100, timeoutMs: 90000 }
            );
            followUpMs += Math.max(gcStepSettle.elapsedMs, playerStepSettle.elapsedMs);
          }
        }

        const playerProbe = await readProbeSnapshot(playerClient.page);
        const gcProbe = await readProbeSnapshot(gcClient.page);

        const iterMs = dlgOpenMs + Math.max(playerAtkSettle.elapsedMs, gcAtkSettle.elapsedMs) + followUpMs;
        runTimes.push(iterMs);
        allSamples.push(iterMs);
        perIterSocket.push({
          playerSocket: playerClient.inspector.snapshot(),
          gcSocket: gcClient.inspector.snapshot(),
          playerPrepareData: playerProbe?.prepareDataCount ?? 0,
          gcPrepareData: gcProbe?.prepareDataCount ?? 0,
          followUpSteps
        });
      }

      resultsByLockMode[lockMode] = {
        timing: summarizeTimingList(runTimes),
        followUpSteps: perIterSocket.map(s => s.followUpSteps),
        medianSocketSentFrames: Math.round(medianOf(perIterSocket.map(s => s.playerSocket.sentFrames))),
        medianSocketTotalBytes: Math.round(medianOf(perIterSocket.map(s => s.playerSocket.totalBytes))),
        medianPlayerPrepareDataCalls: Math.round(medianOf(perIterSocket.map(s => s.playerPrepareData))),
        medianGcPrepareDataCalls: Math.round(medianOf(perIterSocket.map(s => s.gcPrepareData))),
        socketBreakdownSample: perIterSocket.at(-1) ?? null
      };
    }
  } finally {
    await playerClient.page.evaluate(() => globalThis.__SC2_BENCH__?.resetRng?.(null)).catch(() => {});
    await gcClient.page.evaluate(() => globalThis.__SC2_BENCH__?.resetRng?.(null)).catch(() => {});
    await gcClient.page
      .evaluate(async s => {
        await globalThis.game?.settings?.set?.("spycraft2", "lockMode", s.lockMode);
        const npc = s.npcId ? globalThis.game?.actors?.get?.(s.npcId) : null;
        if (npc) {
          const patch = { "ownership.default": s.npcOwnershipDefault };
          if (s.npcVitality !== null) patch["system.vitality.value"] = s.npcVitality;
          if (s.npcWounds !== null) patch["system.wounds.value"] = s.npcWounds;
          await npc.update(patch);
        }
        const combat = globalThis.game?.combat ?? globalThis.game?.combats?.contents?.[0];
        if (combat && s.combatRound !== null) {
          await combat.update({ round: s.combatRound, turn: s.combatTurn });
        }
      }, origState)
      .catch(() => {});
  }

  return {
    regime: "warm",
    samples: {
      forks: 1,
      perFork: allSamples.length,
      batchSize: 1,
      unit: "ms",
      rawByFork: [allSamples]
    },
    timing: summarizeTimingList(allSamples),
    byLockMode: resultsByLockMode,
    checksum: hashText(
      JSON.stringify(Object.entries(resultsByLockMode).map(([mode, row]) => [mode, row.followUpSteps]))
    )
  };
}

/** Scenario 4: Combat Round, 2-Client Broadcast & GC World Reset. */
export async function runCombatAndGcResetScenario({ gcClient, playerClient }) {
  // Ensure 2 sheets + GC Console open on GC, 1 sheet open on Player1.
  await gcClient.page.evaluate(async () => {
    const agents = globalThis.game.actors.filter(a => a.type === "agent").slice(0, 2);
    for (const a of agents) await a.sheet.render({ force: true });
    await globalThis.game.spycraft2?.gc?.open?.({ window: true });
    await globalThis.__sc2Bench?.afterPaint?.();
  });
  await playerClient.page.evaluate(async () => {
    const actor = globalThis.game.user.character ?? globalThis.game.actors.find(a => a.isOwner && a.type === "agent");
    await actor?.sheet?.render({ force: true });
    await globalThis.__sc2Bench?.afterPaint?.();
  });

  const origCombat = await gcClient.page.evaluate(() => {
    const c = globalThis.game?.combat ?? globalThis.game?.combats?.contents?.[0];
    return c ? { round: c.round, turn: c.turn } : null;
  });
  let spentGcDie = false;
  let toggledObjId = null;

  try {
    // Sub-A: Advance 12 combat turns (full round + rollover).
    await resetPair(gcClient, playerClient);

    const gcRoundAnchor = await captureSettleAnchor(gcClient.page, gcClient.inspector);
    const playerRoundAnchor = await captureSettleAnchor(playerClient.page, playerClient.inspector);
    const roundInfo = await gcClient.page.evaluate(async () => {
      const combat = globalThis.game.combat ?? globalThis.game.combats?.contents?.[0];
      if (!combat) throw new Error("No active combat seeded for b2/combat-gc");
      if (!combat.active && typeof combat.activate === "function") await combat.activate();
      const count = Math.max(12, combat.combatants.size);
      const startRound = combat.round;
      for (let t = 0; t < count; t++) await combat.nextTurn();
      return { turns: count, startRound, endRound: combat.round };
    });
    const [gcRoundSettle, playerRoundSettle] = await settlePair(
      gcClient,
      playerClient,
      gcRoundAnchor,
      playerRoundAnchor,
      { timeoutMs: 90000 }
    );
    const gcRoundSocket = gcClient.inspector.snapshot();
    const playerRoundSocket = playerClient.inspector.snapshot();

    // Sub-B: Spend 1 GC Action Die (top up first if depleted on an attached --foundry-url world).
    await gcClient.page.evaluate(async () => {
      const cur = Number(globalThis.game?.settings?.get?.("spycraft2", "gcActionDice") ?? 0);
      if (cur <= 0) await globalThis.game.spycraft2.gcDice.adjust(1, "Benchmark refill");
    });
    await resetPair(gcClient, playerClient);

    const gcDieAnchor = await captureSettleAnchor(gcClient.page, gcClient.inspector);
    const playerDieAnchor = await captureSettleAnchor(playerClient.page, playerClient.inspector);
    await gcClient.page.evaluate(() => globalThis.game.spycraft2.gcDice.adjust(-1, "Benchmark GC action die spend"));
    spentGcDie = true;
    const [gcDieSettle, playerDieSettle] = await settlePair(gcClient, playerClient, gcDieAnchor, playerDieAnchor);
    const gcDieSocket = gcClient.inspector.snapshot();
    const playerDieSocket = playerClient.inspector.snapshot();

    // Sub-C: Toggle first incomplete GC Console mission objective (triggers world-wide actor + token reset).
    await resetPair(gcClient, playerClient);

    const gcMissionAnchor = await captureSettleAnchor(gcClient.page, gcClient.inspector);
    const playerMissionAnchor = await captureSettleAnchor(playerClient.page, playerClient.inspector);
    const objectiveResult = await gcClient.page.evaluate(async () => {
      const mission = globalThis.game.spycraft2?.gc?.mission?.get?.();
      const targetObj = mission?.objectives?.find(o => !o.complete) ?? mission?.objectives?.[0];
      if (!targetObj) throw new Error("No mission objectives seeded for b2/combat-gc");
      // The same mission setting write the old console's objective tick made (its dialogs are gone, #491).
      await globalThis.game.settings.set("spycraft2", "mission", {
        ...mission,
        objectives: mission.objectives.map(o => (o.id === targetObj.id ? { ...o, complete: !o.complete } : o))
      });
      return { ticked: true, objectiveId: targetObj.id };
    });
    toggledObjId = objectiveResult.objectiveId;
    const [gcMissionSettle, playerMissionSettle] = await settlePair(
      gcClient,
      playerClient,
      gcMissionAnchor,
      playerMissionAnchor,
      { timeoutMs: 90000 }
    );
    const gcMissionSocket = gcClient.inspector.snapshot();
    const playerMissionSocket = playerClient.inspector.snapshot();

    const totalSamples = [
      Math.max(gcRoundSettle.elapsedMs, playerRoundSettle.elapsedMs),
      Math.max(gcDieSettle.elapsedMs, playerDieSettle.elapsedMs),
      Math.max(gcMissionSettle.elapsedMs, playerMissionSettle.elapsedMs)
    ];

    return {
      regime: "warm",
      samples: { forks: 1, perFork: 3, batchSize: 1, unit: "ms", rawByFork: [totalSamples] },
      timing: summarizeTimingList(totalSamples),
      subCases: {
        combatRound12Turns: {
          ...roundInfo,
          gc: { settleMs: Number(gcRoundSettle.elapsedMs.toFixed(2)), socket: gcRoundSocket },
          player: { settleMs: Number(playerRoundSettle.elapsedMs.toFixed(2)), socket: playerRoundSocket }
        },
        gcActionDieChatStorm: {
          gc: { settleMs: Number(gcDieSettle.elapsedMs.toFixed(2)), socket: gcDieSocket },
          player: { settleMs: Number(playerDieSettle.elapsedMs.toFixed(2)), socket: playerDieSocket }
        },
        missionObjectiveWorldReset: {
          ...objectiveResult,
          gc: { settleMs: Number(gcMissionSettle.elapsedMs.toFixed(2)), socket: gcMissionSocket },
          player: {
            settleMs: Number(playerMissionSettle.elapsedMs.toFixed(2)),
            socket: playerMissionSocket
          }
        }
      },
      checksum: hashText(JSON.stringify({ round: roundInfo.endRound, objectiveTicked: objectiveResult.ticked }))
    };
  } finally {
    await gcClient.page
      .evaluate(
        async ({ objId, restoreDie, combatState }) => {
          if (objId) await globalThis.game?.spycraft2?.gc?.mission?.changeEntry?.("objectives", objId, "complete");
          if (restoreDie) await globalThis.game?.spycraft2?.gcDice?.adjust?.(1, "Benchmark restore");
          const c = globalThis.game?.combat ?? globalThis.game?.combats?.contents?.[0];
          if (c && combatState) await c.update({ round: combatState.round, turn: combatState.turn });
        },
        { objId: toggledObjId, restoreDie: spentGcDie, combatState: origCombat }
      )
      .catch(() => {});
  }
}

/** Scenario 5: Compendium Browser (cold vs warm LevelDB getIndex I/O, 5-char filter, 5 previews). */
export async function runCompendiumBrowserScenario(page, cdp) {
  await cdp.collectGarbage();
  await resetProbeCounters(page);

  // Instrument renderResults / renderPreview on SpycraftBrowser.prototype BEFORE constructing the instance.
  await page.evaluate(() => {
    const proto = globalThis.game.spycraft2.SpycraftBrowser.prototype;
    if (!proto._b2OrigRenderResults) {
      proto._b2OrigRenderResults = proto.renderResults;
      proto.renderResults = function (...args) {
        return Promise.resolve(proto._b2OrigRenderResults.apply(this, args)).finally(() => {
          this._b2ResultsSeq = (this._b2ResultsSeq ?? 0) + 1;
        });
      };
    }
    if (!proto._b2OrigRenderPreview) {
      proto._b2OrigRenderPreview = proto.renderPreview;
      proto.renderPreview = function (...args) {
        return Promise.resolve(proto._b2OrigRenderPreview.apply(this, args)).finally(() => {
          this._b2PreviewSeq = (this._b2PreviewSeq ?? 0) + 1;
        });
      };
    }
  });

  try {
    const coldStart = await browserNow(page);
    await page.evaluate(async () => {
      const Browser = globalThis.game.spycraft2.SpycraftBrowser;
      const actor = globalThis.game.actors.find(a => a.type === "agent");
      globalThis.__b2Browser = new Browser({ actor, itemType: "gear" });
      await globalThis.__b2Browser.render({ force: true });
      await globalThis.__sc2Bench?.afterPaint?.();
    });
    const coldMs = (await browserNow(page)) - coldStart;
    const coldProbe = await readProbeSnapshot(page);

    await page.evaluate(async () => {
      await globalThis.__b2Browser.close();
    });
    await resetProbeCounters(page);

    const warmStart = await browserNow(page);
    await page.evaluate(async () => {
      await globalThis.__b2Browser.render({ force: true });
      await globalThis.__sc2Bench?.afterPaint?.();
    });
    const warmMs = (await browserNow(page)) - warmStart;
    const warmProbe = await readProbeSnapshot(page);

    await page.evaluate(() => {
      const app = globalThis.__b2Browser;
      if (app) {
        app._b2ResultsSeq = 0;
        app._b2PreviewSeq = 0;
      }
    });
    // 5-char search typing via trusted keyboard events; await completion of debounced renderResults().
    await resetProbeCounters(page);
    const searchInput = page.locator('.application input[name="search"], .window-app input[name="search"]').first();
    const searchCoords = await resolveBoxCenter(searchInput);
    await trustedClick(page, searchCoords);
    const beforeSearchSeq = await page.evaluate(() => globalThis.__b2Browser._b2ResultsSeq);
    const filterStart = await browserNow(page);
    const win = await page.evaluate(() => {
      globalThis.__b2SearchWin = globalThis.__sc2Bench.beginWindow({ trackRaf: true });
      return true;
    });
    await trustedType(page, "radio");
    await page.waitForFunction(
      ({ minSeq }) => {
        const app = globalThis.__b2Browser;
        return app?.filters?.search === "radio" && (app?._b2ResultsSeq ?? 0) > minSeq;
      },
      { minSeq: beforeSearchSeq },
      { timeout: 15000 }
    );
    await afterPaintInPage(page);
    const filterMs = (await browserNow(page)) - filterStart;
    const filterWin = win ? await page.evaluate(() => globalThis.__sc2Bench.endWindow(globalThis.__b2SearchWin)) : null;
    const filterProbe = await readProbeSnapshot(page);

    // Clear filter and await completion of its debounced renderResults() so all preview rows are restored.
    const beforeClearSeq = await page.evaluate(() => globalThis.__b2Browser._b2ResultsSeq);
    await searchInput.fill("");
    await page.waitForFunction(
      ({ minSeq }) => {
        const app = globalThis.__b2Browser;
        return app?.filters?.search === "" && (app?._b2ResultsSeq ?? 0) > minSeq;
      },
      { minSeq: beforeClearSeq },
      { timeout: 15000 }
    );
    await afterPaintInPage(page);

    // Click 5 rows to exercise real LevelDB getDocument + enrichHTML preview, awaiting each async preview render.
    await resetProbeCounters(page);
    const previewStart = await browserNow(page);
    const availableRows = await page.locator(".browser-list [data-uuid]").count();
    if (availableRows === 0) {
      throw new Error("Compendium browser rendered zero rows after clearing search filter.");
    }
    const rowCount = Math.min(5, availableRows);
    if (rowCount === 1) {
      await page.evaluate(() => {
        if (globalThis.__b2Browser) globalThis.__b2Browser.selected = null;
      });
    }
    const order = Array.from({ length: rowCount }, (_, i) => (i + 1) % rowCount);
    for (const idx of order) {
      const beforePreviewSeq = await page.evaluate(() => globalThis.__b2Browser._b2PreviewSeq);
      const rowLoc = page.locator(".browser-list [data-uuid]").nth(idx);
      const targetUuid = await rowLoc.getAttribute("data-uuid");
      const rowCoords = await resolveBoxCenter(rowLoc);
      await trustedClick(page, rowCoords);
      await page.waitForFunction(
        ({ uuid, minSeq }) => {
          const preview = document.querySelector(".browser-preview");
          const app = globalThis.__b2Browser;
          return preview?.dataset?.uuid === uuid && (app?._b2PreviewSeq ?? 0) > minSeq;
        },
        { uuid: targetUuid, minSeq: beforePreviewSeq },
        { timeout: 10000 }
      );
      await afterPaintInPage(page);
    }
    const previewMs = (await browserNow(page)) - previewStart;
    const previewProbe = await readProbeSnapshot(page);

    await page.evaluate(async () => {
      if (globalThis.__b2Browser?.rendered) await globalThis.__b2Browser.close();
    });

    const times = [coldMs, warmMs, filterMs, previewMs];
    return {
      regime: "mixed",
      samples: { forks: 1, perFork: 4, batchSize: 1, unit: "ms", rawByFork: [times] },
      timing: summarizeTimingList(times),
      coldOpenMs: Number(coldMs.toFixed(2)),
      warmOpenMs: Number(warmMs.toFixed(2)),
      filterSearchMs: Number(filterMs.toFixed(2)),
      fiveRowPreviewMs: Number(previewMs.toFixed(2)),
      getIndexCallsCold: coldProbe?.getIndexCalls ?? 0,
      getIndexCallsWarm: warmProbe?.getIndexCalls ?? 0,
      getIndexCallsFilter: filterProbe?.getIndexCalls ?? 0,
      enrichCallsPreview: previewProbe?.enrichCalls ?? 0,
      eventTiming: filterWin ?? null,
      checksum: hashText(JSON.stringify({ rowCount, hasFilter: Boolean(filterWin) }))
    };
  } finally {
    await page
      .evaluate(() => {
        const proto = globalThis.game?.spycraft2?.SpycraftBrowser?.prototype;
        if (!proto) return;
        if (proto._b2OrigRenderResults) {
          proto.renderResults = proto._b2OrigRenderResults;
          delete proto._b2OrigRenderResults;
        }
        if (proto._b2OrigRenderPreview) {
          proto.renderPreview = proto._b2OrigRenderPreview;
          delete proto._b2OrigRenderPreview;
        }
      })
      .catch(() => {});
  }
}

/** Run full Mode B2 suite against disposable Foundry v14 instance with clean snapshot restores. */
export async function runB2Suite({
  repoRoot,
  foundryAppPath,
  dataDir,
  worldId = DEFAULT_WORLD_ID,
  licenseSourcePath = null,
  foundryUrl = null,
  caseFilter = null,
  bundleMode = null,
  latency = null,
  throttle = 1,
  iters = null,
  trace = false,
  allowMutation = false
}) {
  if (!foundryUrl) ensureFoundryLicense({ dataDir, licenseSourcePath });
  validateCaseFilter(caseFilter, B2_CASE_IDS, "Mode B2");

  const wants = id => !caseFilter || caseFilter.includes(id);
  const cases = {};
  let chromiumVersion = null;

  if (wants("b2/world-load")) {
    if (foundryUrl) {
      throw new Error("--foundry-url cannot be combined with b2/world-load snapshot/bundle matrix.");
    }
    const worldLoadRes = await runWorldLoadScenario({
      repoRoot,
      foundryAppPath,
      dataDir,
      worldId,
      bundleFilter: bundleMode,
      latencyFilter: latency,
      throttle,
      trace
    });
    chromiumVersion ??= worldLoadRes.chromium ?? null;
    delete worldLoadRes.chromium;
    cases["b2/world-load"] = worldLoadRes;
  }

  const interactiveSpecs = [
    {
      id: "b2/agent-sheet",
      withPlayer: false,
      run: ({ gcClient }) =>
        runAgentSheetScenario(gcClient.page, gcClient.cdp, gcClient.inspector, { iters: iters ?? 5, trace })
    },
    {
      id: "b2/roll-damage",
      withPlayer: true,
      run: ({ gcClient, playerClient }) => runRollAndDamageScenario({ gcClient, playerClient, iters: iters ?? 3 })
    },
    {
      id: "b2/combat-gc",
      withPlayer: true,
      run: ({ gcClient, playerClient }) => runCombatAndGcResetScenario({ gcClient, playerClient })
    },
    {
      id: "b2/compendium-browser",
      withPlayer: false,
      run: ({ gcClient }) => runCompendiumBrowserScenario(gcClient.page, gcClient.cdp)
    }
  ].filter(spec => wants(spec.id));

  if (interactiveSpecs.length > 0 && !foundryUrl) {
    await stageSystem({ repoRoot, dataDir, mode: bundleMode ?? "dev" });
    await stageBenchProbe({ repoRoot, dataDir });
  }

  const runSession = async (specs, { externalUrl = null } = {}) => {
    const needsPlayer = specs.some(s => s.withPlayer);
    let server = null;
    let browser = null;
    let baseUrl = externalUrl;

    try {
      if (!baseUrl) {
        await restoreWorldSnapshot(dataDir, worldId);
        server = await startFoundryServer({ foundryAppPath, dataDir, worldId });
        baseUrl = server.url;
      }

      browser = await launchChromiumForFoundry(chromium, { headed: false, gpu: false });
      chromiumVersion ??= browser.version();
      const gcRaw = await createFoundryClientContext(browser, { baseUrl, noCanvas: true });
      await gcRaw.cdp.setCpuThrottling(throttle);
      const gcInspector = await attachSocketInspector(gcRaw.cdp.cdp, gcRaw.page);
      await joinWorldAsUser(gcRaw.page, { baseUrl, username: "GC" });
      if (externalUrl) {
        const targetCheck = await gcRaw.page.evaluate(expectedWorldId => {
          const g = globalThis.game;
          const hasBenchScene = Boolean(
            g?.scenes?.some?.(s => s.flags?.spycraft2Bench?.seeded === true || s.name === "Embassy Courtyard")
          );
          const hasBenchActor = Boolean(g?.actors?.some?.(a => a.name === "Bench Agent 1"));
          return {
            worldId: g?.world?.id ?? null,
            seeded: g?.world?.id === expectedWorldId && hasBenchScene && hasBenchActor
          };
        }, worldId);
        assertSeededTargetWorld(targetCheck, { expectedWorldId: worldId, allowMutation });
      }
      const gcClient = { ...gcRaw, inspector: gcInspector };

      let playerClient = null;
      if (needsPlayer) {
        const playerRaw = await createFoundryClientContext(browser, { baseUrl, noCanvas: true });
        await playerRaw.cdp.setCpuThrottling(throttle);
        const playerInspector = await attachSocketInspector(playerRaw.cdp.cdp, playerRaw.page);
        await joinWorldAsUser(playerRaw.page, { baseUrl, username: "Player1" });
        playerClient = { ...playerRaw, inspector: playerInspector };
      }

      await Promise.all(
        [gcClient, playerClient]
          .filter(Boolean)
          .map(client => waitForSettle(client.page, client.inspector, { startTs: 0, quietMs: 150 }))
      );

      for (const spec of specs) {
        cases[spec.id] = await spec.run({ gcClient, playerClient });
      }

      if (playerClient) await playerClient.context.close();
      await gcClient.context.close();
    } finally {
      if (browser) await browser.close().catch(() => {});
      if (server) await server.stop().catch(() => {});
    }
  };

  if (interactiveSpecs.length > 0) {
    if (foundryUrl) {
      await runSession(interactiveSpecs, { externalUrl: foundryUrl });
    } else {
      // Run each interactive scenario from a fresh stopped snapshot so mutated world state never leaks across cases.
      for (const spec of interactiveSpecs) {
        await runSession([spec]);
      }
    }
  }

  return {
    chromium: chromiumVersion,
    cases
  };
}
