/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Disposable Foundry v14 server & Playwright browser session manager for live acceptance.
 * Strictly loopback-only, isolated data directory, always stops server/browser and deletes
 * the data directory (including copied license.json) on exit or failure.
 */
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "@playwright/test";

import {
  allocateEphemeralPort,
  assertSafeBenchDataDir,
  createFoundryClientContext,
  discoverFoundryAppPath,
  ensureFoundryLicense,
  ensureWorldManifest,
  joinWorldAsUser,
  readFoundryVersion,
  removeDirWithRetry,
  stageSystem,
  startFoundryServer
} from "../bench-browser/foundry-harness.mjs";
import { isSpycraftOriginatedError } from "./lib/payload-diff.mjs";

export const ACCEPT_WORLD_ID = "spycraft2-accept-834";

const HEADLESS_CANVAS_ARGS = [
  "--disable-background-timer-throttling",
  "--disable-renderer-backgrounding",
  "--disable-backgrounding-occluded-windows",
  "--enable-unsafe-swiftshader",
  "--use-angle=swiftshader",
  "--ignore-gpu-blocklist"
];

/** Attach pageerror and console error collectors from page creation. */
export function attachErrorCollectors(page, clientName, report) {
  page.on("pageerror", err => {
    const entry = {
      client: clientName,
      at: new Date().toISOString(),
      message: String(err?.message ?? err),
      stack: String(err?.stack ?? "").slice(0, 600),
      spycraftOriginated: isSpycraftOriginatedError(err)
    };
    report.pageErrors.push(entry);
  });
  page.on("console", msg => {
    if (msg.type() === "error") {
      report.consoleErrors.push({
        client: clientName,
        at: new Date().toISOString(),
        text: msg.text().slice(0, 500)
      });
    }
  });
}

/** Launch Chromium suitable for live Foundry v14 (with canvas support in headless mode). */
export async function launchAcceptBrowser({ headed = false } = {}) {
  return chromium.launch({
    headless: !headed,
    args: headed
      ? [
          "--disable-background-timer-throttling",
          "--disable-renderer-backgrounding",
          "--disable-backgrounding-occluded-windows"
        ]
      : HEADLESS_CANVAS_ARGS
  });
}

/** Join the live world as a named user with error collection attached from the start. */
export async function openClient(
  browser,
  {
    baseUrl,
    username,
    clientName = username,
    report,
    noCanvas = false,
    viewport = { width: 1366, height: 768 },
    timeoutMs = 60000
  }
) {
  const client = await createFoundryClientContext(browser, {
    baseUrl,
    noCanvas,
    viewport
  });
  attachErrorCollectors(client.page, clientName, report);
  await joinWorldAsUser(client.page, { baseUrl, username, timeoutMs });
  if (!noCanvas) {
    await client.page
      .waitForFunction(() => Boolean(globalThis.canvas?.ready), null, { timeout: 25000 })
      .catch(() => {});
  }
  return client;
}

/** Unpause the Foundry game (Foundry starts paused on boot). */
export async function unpauseGame(page) {
  await page.evaluate(async () => {
    if (globalThis.game?.paused) {
      await globalThis.game.togglePause(false, { broadcast: true });
    }
  });
}

/** Dismiss any active Foundry Welcome Tour and UserConfig setup modals. */
export async function dismissWelcomeTourAndModals(page) {
  await page.evaluate(async () => {
    try {
      await globalThis.foundry?.nue?.Tour?.activeTour?.exit?.();
    } catch {}
    for (const app of [...(globalThis.foundry?.applications?.instances?.values?.() ?? [])]) {
      if (app?.id?.startsWith?.("UserConfig") || app?.id === "tour-management") {
        try {
          await app.close();
        } catch {}
      }
    }
  });
}

/** Check whether a Welcome Tour tooltip or setup modal overlaps primary interactive controls. */
export async function detectTourOrModalOverlap(page) {
  return page.evaluate(() => {
    const tourEl = document.querySelector(".tour, .tour-overlay, #tour-fadeout");
    const setupModal = document.querySelector('[id^="UserConfig"], .user-config');
    const visible = el => {
      if (!el) return false;
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    return {
      tourVisible: visible(tourEl),
      setupModalVisible: visible(setupModal)
    };
  });
}

/** Close all open Actor sheets, DialogV2 windows, and popouts. */
export async function closeOpenWindows(page) {
  await page.evaluate(async () => {
    const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
    for (const app of [...(globalThis.foundry?.applications?.instances?.values?.() ?? [])]) {
      const id = String(app?.id ?? "");
      if (
        (DialogV2 && app instanceof DialogV2) ||
        app?.document?.documentName === "Actor" ||
        app?.document?.documentName === "Item" ||
        id.includes("popout")
      ) {
        try {
          await app.close();
        } catch {}
      }
    }
  });
  await page.waitForTimeout(200);
}

/** Expand the Foundry right sidebar if collapsed, and optionally activate a tab. */
export async function expandSidebar(page, tab = null) {
  await page.evaluate(async targetTab => {
    const sidebar = globalThis.ui?.sidebar;
    if (sidebar?.expanded === false && typeof sidebar.expand === "function") {
      await sidebar.expand();
    } else if (sidebar?._collapsed && typeof sidebar.expand === "function") {
      await sidebar.expand();
    }
    if (targetTab && typeof sidebar?.changeTab === "function") {
      sidebar.changeTab(targetTab, "primary");
    } else if (targetTab && typeof sidebar?.activateTab === "function") {
      sidebar.activateTab(targetTab);
    }
  }, tab);
  await page.waitForTimeout(250);
}

/**
 * Switch Foundry v14 `core.uiConfig` colorScheme ("light" | "dark").
 * Changing uiConfig redraws the canvas; wait for `canvas.ready` when canvas is active.
 */
export async function setUiTheme(page, scheme, { waitForCanvas = true } = {}) {
  await page.evaluate(async target => {
    const current = globalThis.game.settings.get("core", "uiConfig") ?? {};
    const next = {
      ...current,
      colorScheme: {
        ...(current.colorScheme ?? {}),
        interface: target,
        applications: target
      }
    };
    await globalThis.game.settings.set("core", "uiConfig", next);
  }, scheme);
  if (waitForCanvas) {
    await page.waitForFunction(() => Boolean(globalThis.canvas?.ready), null, { timeout: 20000 }).catch(() => {});
  }
  await page.waitForTimeout(400);
}

/**
 * Close a detached/popout Playwright page via `window.close()` inside the page
 * and wait ~2.6s so Foundry cleans up its window state cleanly.
 */
export async function closeDetachedPage(detachedPage) {
  if (!detachedPage || detachedPage.isClosed()) return;
  await detachedPage.evaluate(() => window.close()).catch(() => {});
  await new Promise(r => setTimeout(r, 2600));
}

/** Blur active elements in the main window before testing shortcuts in a detached window. */
export async function blurMainWindowForDetached(mainPage) {
  await mainPage.evaluate(() => {
    if (document.activeElement && typeof document.activeElement.blur === "function") {
      document.activeElement.blur();
    }
  });
}

/** Save a screenshot into `<outDir>/screenshots/<name>` and return its relative path. */
export async function captureScreenshot(page, outDir, name) {
  const dir = join(outDir, "screenshots");
  mkdirSync(dir, { recursive: true });
  const safeName = name.endsWith(".png") ? name : `${name}.png`;
  const fullPath = join(dir, safeName);
  await page.screenshot({ path: fullPath, fullPage: false });
  return `screenshots/${safeName}`;
}

/**
 * Manage the full lifecycle of a disposable Foundry v14 server + isolated data directory.
 * Always stops the server and deletes `dataDir` in `cleanup()`.
 */
export async function startDisposableFoundry({ repoRoot, dataDir, foundryAppPath = null, worldId = ACCEPT_WORLD_ID }) {
  const resolvedApp = discoverFoundryAppPath(foundryAppPath);
  if (!resolvedApp) {
    throw new Error("Foundry VTT v14 installation not found. Set FOUNDRY_APP_PATH or pass --foundry-app=<path>.");
  }
  if (!existsSync(join(repoRoot, "packs", "sample-agents"))) {
    throw new Error('Compendium packs are not built. Run "npm run build" before running live acceptance.');
  }

  // Clean any leftover isolated dataDir before staging, strictly guarded by assertSafeBenchDataDir.
  if (existsSync(dataDir)) {
    assertSafeBenchDataDir(dataDir);
    await removeDirWithRetry(dataDir);
  }
  assertSafeBenchDataDir(dataDir);

  let server = null;
  let cleaned = false;
  async function cleanup() {
    if (cleaned) return;
    cleaned = true;
    if (server) {
      try {
        await server.stop();
      } catch {}
    }
    try {
      if (existsSync(dataDir)) {
        await removeDirWithRetry(dataDir, { attempts: 12, delayMs: 300 });
      }
    } catch (err) {
      console.error(`Warning: failed to delete isolated data directory ${dataDir}: ${err.message}`);
    }
  }

  try {
    ensureFoundryLicense({ dataDir });
    await stageSystem({ repoRoot, dataDir, mode: "dev" });
    ensureWorldManifest({
      repoRoot,
      dataDir,
      foundryAppPath: resolvedApp,
      worldId,
      title: "Spycraft 2.0 Live Acceptance (#834)"
    });

    const port = await allocateEphemeralPort();
    server = await startFoundryServer({
      foundryAppPath: resolvedApp,
      dataDir,
      worldId,
      port,
      startupTimeoutMs: 90000
    });
    const foundryMeta = readFoundryVersion(resolvedApp);
    return { server, foundryAppPath: resolvedApp, foundryVersion: foundryMeta.version, worldId, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
