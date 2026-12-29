/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Disposable Foundry v14 server & Playwright browser session manager for live acceptance.
 * Strictly loopback-only, isolated data directory, always stops server/browser and deletes
 * the data directory (including copied license.json) on exit or failure.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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

/** Attach pageerror and console collectors from page creation (keeping full stacks and all console text). */
export function attachErrorCollectors(page, clientName, report) {
  const consoleHistory = [];
  page.on("pageerror", err => {
    const entry = {
      client: clientName,
      at: new Date().toISOString(),
      message: String(err?.message ?? err),
      stack: String(err?.stack ?? ""),
      spycraftOriginated: isSpycraftOriginatedError(err)
    };
    report.pageErrors.push(entry);
  });
  page.on("console", msg => {
    const text = msg.text();
    const loc = msg.location?.();
    const location = loc?.url ? `${loc.url}:${loc.lineNumber ?? 0}:${loc.columnNumber ?? 0}` : "";
    consoleHistory.push({
      seq: consoleHistory.length + 1,
      type: msg.type(),
      at: Date.now(),
      text,
      location
    });
    if (msg.type() === "error") {
      const isTypeError = /\bTypeError\b/i.test(text);
      const spycraftOriginated = isSpycraftOriginatedError({ message: text, url: location });
      report.consoleErrors.push({
        client: clientName,
        at: new Date().toISOString(),
        text,
        location,
        isTypeError,
        spycraftOriginated
      });
    }
  });
  return {
    markConsole: () => consoleHistory.length,
    consoleSince: idx => consoleHistory.slice(idx)
  };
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
  const consoleTracker = attachErrorCollectors(client.page, clientName, report);
  await joinWorldAsUser(client.page, { baseUrl, username, timeoutMs });
  if (!noCanvas) {
    await client.page
      .waitForFunction(() => Boolean(globalThis.canvas?.ready), null, { timeout: 25000 })
      .catch(() => {});
  }
  return { ...client, ...consoleTracker };
}

/** Unpause the Foundry game (Foundry starts paused on boot). */
export async function unpauseGame(page) {
  await page.evaluate(async () => {
    if (globalThis.game?.paused) {
      await globalThis.game.togglePause(false, { broadcast: true });
    }
  });
}

/**
 * Deterministically force Foundry's CONFIG.Dice.randomUniform so a d20 roll lands on `face` (1..20).
 * Foundry v14's Die#roll maps u inversely (u near 0 -> 20, u near 1 -> 1).
 * Always pair with clearForcedD20(page) in a finally block.
 */
export async function setForcedD20(page, face) {
  await page.evaluate(targetFace => {
    const diceCfg = globalThis.CONFIG?.Dice;
    if (!diceCfg) return;
    if (!globalThis.__sc2OrigRandomUniform) {
      globalThis.__sc2OrigRandomUniform = diceCfg.randomUniform;
    }
    const u = Math.max(0.001, Math.min(0.999, (20 - Number(targetFace) + 0.5) / 20));
    diceCfg.randomUniform = () => u;
  }, face);
}

/** Restore Foundry's original CONFIG.Dice.randomUniform. */
export async function clearForcedD20(page) {
  await page.evaluate(() => {
    if (globalThis.CONFIG?.Dice && globalThis.__sc2OrigRandomUniform) {
      globalThis.CONFIG.Dice.randomUniform = globalThis.__sc2OrigRandomUniform;
      globalThis.__sc2OrigRandomUniform = null;
    }
  });
}

/**
 * Restore all fixture actors and scene tokens to healthy, non-incapacitated baseline state
 * so no earlier check (e.g., Blast damage) can leave an actor dead/unconscious for later rows.
 */
export async function resetFixtureHealth(page, fixtures) {
  await page.evaluate(async fx => {
    const g = globalThis.game;
    const { recordReplacementPatch } = await import("/systems/spycraft2/module/rules/record-patch.mjs");
    const clearStatuses = new Set([
      "dead",
      "dying",
      "unconscious",
      "stunned",
      "sprawled",
      "prone",
      "blind",
      "blinded",
      "deafened",
      "shaken",
      "hidden"
    ]);
    const baselineActors = fx.seededBaseline?.actors ?? {};
    const baselineTokens = fx.seededBaseline?.tokens ?? {};
    const baselineTokenDocs = fx.seededBaseline?.tokenDocs ?? {};
    const baselineCombatants = fx.seededBaseline?.combatants ?? {};

    const restoreActor = async (actor, baseline = null) => {
      if (!actor) return;
      const patch = {};
      const vitMax = baseline?.vitalityMax ?? actor.system?.vitality?.max;
      const wndMax = baseline?.woundsMax ?? actor.system?.wounds?.max;
      if (vitMax != null && actor.system?.vitality) patch["system.vitality.value"] = vitMax;
      if (wndMax != null && actor.system?.wounds) patch["system.wounds.value"] = wndMax;
      if (actor.type === "npc") {
        patch["system.defense.misc"] = baseline?.defenseMisc ?? 0;
        const currentTrack = actor.system?.damageTrack;
        const seedTrack = baseline?.damageTrack ?? null;
        if (seedTrack) {
          Object.assign(patch, recordReplacementPatch("system.damageTrack", seedTrack, currentTrack ?? {}));
        } else if (currentTrack) {
          Object.assign(
            patch,
            recordReplacementPatch("system.damageTrack", { accumulated: 0, failures: 0, state: "active" }, currentTrack)
          );
        }
      } else if (actor.type === "agent" && baseline?.actionDiceValue != null) {
        patch["system.actionDice.value"] = baseline.actionDiceValue;
      }

      if (Object.keys(patch).length) await actor.update(patch);

      // Restore `flags.spycraft2` in a second pass after `system.*` updates so any hook side-effects
      // (such as `rollDicePaid`) are also returned to the exact seeded snapshot.
      if (baseline?.flagsSpycraft2 !== undefined) {
        const currentFlags = actor.flags?.spycraft2 ?? {};
        if (JSON.stringify(currentFlags) !== JSON.stringify(baseline.flagsSpycraft2)) {
          await actor.update(recordReplacementPatch("flags.spycraft2", baseline.flagsSpycraft2, currentFlags));
        }
      }

      // Remove effects added after seeding (including critical-injury ActiveEffects).
      const seededEffectSet = baseline?.effectIds ? new Set(baseline.effectIds) : null;
      const toDeleteEffects = [...(actor.effects ?? [])]
        .filter(e =>
          seededEffectSet ? !seededEffectSet.has(e.id) : [...(e.statuses ?? [])].some(s => clearStatuses.has(s))
        )
        .map(e => e.id);
      if (toDeleteEffects.length) await actor.deleteEmbeddedDocuments("ActiveEffect", toDeleteEffects);

      // Restore weapon ammunition to seeded baseline.
      if (baseline?.weaponAmmo) {
        const ammoUpdates = [];
        for (const [itemId, ammo] of Object.entries(baseline.weaponAmmo)) {
          const item = actor.items?.get?.(itemId);
          if (!item || ammo?.shotsLoaded == null) continue;
          if (item.system?.shotsLoaded !== ammo.shotsLoaded) {
            ammoUpdates.push({ _id: itemId, "system.shotsLoaded": ammo.shotsLoaded });
          }
        }
        if (ammoUpdates.length) await actor.updateEmbeddedDocuments("Item", ammoUpdates);
      }
    };

    const actorIds = [fx.p1SampleId, fx.p2SampleId, fx.layoutStressAgentId, ...Object.values(fx.npcs ?? {})].filter(
      Boolean
    );
    for (const id of actorIds) await restoreActor(g.actors.get(id), baselineActors[id] ?? null);

    const scene = g.scenes.get(fx.scenes?.tactical);
    const tokenDocUpdates = [];
    for (const tok of scene?.tokens ?? []) {
      const tokBase = baselineTokenDocs[tok.id];
      if (tokBase) {
        const tokPatch = {
          _id: tok.id,
          hidden: tokBase.hidden,
          ...recordReplacementPatch("flags.spycraft2", tokBase.flagsSpycraft2, tok.flags?.spycraft2 ?? {})
        };
        tokenDocUpdates.push(tokPatch);
      }
      if (!tok.actorLink && tok.actor) await restoreActor(tok.actor, baselineTokens[tok.id] ?? null);
    }
    if (tokenDocUpdates.length) await scene.updateEmbeddedDocuments("Token", tokenDocUpdates);

    // Restore every combatant's initiative, hidden, defeated first, then restore full `flags.spycraft2`
    // in a second pass so any fluid-initiative hook side-effects from the initiative restore are also cleared.
    const combat = g.combats.get(fx.combatId);
    if (combat) {
      const coreUpdates = [];
      for (const c of combat.combatants ?? []) {
        const cBase = baselineCombatants[c.id];
        if (!cBase) continue;
        if (
          (c.initiative ?? null) !== cBase.initiative ||
          Boolean(c.hidden) !== cBase.hidden ||
          Boolean(c.defeated) !== cBase.defeated
        ) {
          coreUpdates.push({
            _id: c.id,
            initiative: cBase.initiative,
            hidden: cBase.hidden,
            defeated: cBase.defeated
          });
        }
      }
      if (coreUpdates.length) await combat.updateEmbeddedDocuments("Combatant", coreUpdates);

      const flagUpdates = [];
      for (const c of combat.combatants ?? []) {
        const cBase = baselineCombatants[c.id];
        if (!cBase) continue;
        const flagPatch = recordReplacementPatch("flags.spycraft2", cBase.flagsSpycraft2, c.flags?.spycraft2 ?? {});
        if (Object.keys(flagPatch).length) {
          flagUpdates.push({ _id: c.id, ...flagPatch });
        }
      }
      if (flagUpdates.length) await combat.updateEmbeddedDocuments("Combatant", flagUpdates);
    }
  }, fixtures);
}

/**
 * Pan canvas to (worldX, worldY) and convert world pixel coordinates to viewport screen coordinates
 * via canvas.stage.worldTransform so Playwright can perform real canvas pointer clicks/drags.
 */
export async function worldPointToScreen(page, worldX, worldY, { pan = true } = {}) {
  if (pan) {
    await page.evaluate(
      async ({ x, y }) => {
        await globalThis.canvas?.animatePan?.({ x, y, scale: 1, duration: 100 });
      },
      { x: worldX, y: worldY }
    );
    await page.waitForTimeout(150);
  }
  return page.evaluate(
    ({ x, y }) => {
      const stage = globalThis.canvas?.stage;
      const view = globalThis.canvas?.app?.canvas ?? globalThis.canvas?.app?.view;
      if (!stage || !view) return null;
      const r = view.getBoundingClientRect();
      const pt = stage.worldTransform.apply({ x, y });
      const sx = globalThis.canvas.app.screen?.width || r.width;
      const sy = globalThis.canvas.app.screen?.height || r.height;
      return {
        x: r.left + (pt.x * r.width) / sx,
        y: r.top + (pt.y * r.height) / sy
      };
    },
    { x: worldX, y: worldY }
  );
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

/** Close all open Actor sheets, DialogV2 windows, popovers, and popouts. */
export async function closeOpenWindows(page) {
  await page.evaluate(async () => {
    for (const el of document.querySelectorAll("[popover]")) {
      try {
        el.hidePopover?.();
      } catch {}
    }
    const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
    for (const app of [...(globalThis.foundry?.applications?.instances?.values?.() ?? [])]) {
      const id = String(app?.id ?? "");
      if (
        (DialogV2 && app instanceof DialogV2) ||
        app?.element?.tagName === "DIALOG" ||
        id.startsWith("dialog") ||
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
 * Run a minimal synthetic core-only Foundry v14 control world in the isolated dataDir.
 * Generates a bare system manifest at run time (zero Foundry or third-party code copied),
 * captures baseline core document replication on a non-GM Player client, and stops the server
 * before returning so only one Foundry server ever runs at a time.
 */
export async function runCoreOnlyControlWorld({
  browser,
  dataDir,
  foundryAppPath = null,
  report,
  onRegisterCleanup = null
}) {
  const resolvedApp = discoverFoundryAppPath(foundryAppPath);
  if (!resolvedApp) {
    throw new Error("Foundry VTT v14 installation not found for core-only control.");
  }
  const { version: coreVersion, generation } = readFoundryVersion(resolvedApp);
  const controlSysId = "core-control";
  const controlWorldId = "core-control-world";

  if (existsSync(dataDir)) {
    assertSafeBenchDataDir(dataDir);
    await removeDirWithRetry(dataDir);
  }
  assertSafeBenchDataDir(dataDir);

  let server = null;
  let spawnedStop = null;
  let gcCtx = null;
  let plCtx = null;
  let cleaned = false;
  const cleanupControl = async () => {
    if (cleaned) return;
    cleaned = true;
    if (plCtx) {
      await plCtx.context.close().catch(() => {});
      plCtx = null;
    }
    if (gcCtx) {
      await gcCtx.context.close().catch(() => {});
      gcCtx = null;
    }
    if (server) {
      await server.stop().catch(() => {});
      server = null;
      spawnedStop = null;
    } else if (spawnedStop) {
      await spawnedStop().catch(() => {});
      spawnedStop = null;
    }
    if (existsSync(dataDir)) {
      try {
        await removeDirWithRetry(dataDir, { attempts: 12, delayMs: 300 });
      } catch (err) {
        console.error(`Warning: failed to delete core-control data directory ${dataDir}: ${err.message}`);
      }
    }
  };
  onRegisterCleanup?.(cleanupControl);
  try {
    ensureFoundryLicense({ dataDir });
    const sysDir = join(dataDir, "Data", "systems", controlSysId);
    mkdirSync(sysDir, { recursive: true });
    writeFileSync(
      join(sysDir, "system.json"),
      `${JSON.stringify(
        {
          id: controlSysId,
          title: "Core Control (Minimal Synthetic)",
          description: "Minimal empty system manifest generated at runtime for core-only control checks.",
          version: "0.0.1",
          compatibility: { minimum: String(generation), verified: String(generation) },
          esmodules: ["core-control.mjs"],
          documentTypes: { Actor: { base: {} }, Item: { base: {} } }
        },
        null,
        2
      )}\n`,
      "utf8"
    );
    writeFileSync(join(sysDir, "core-control.mjs"), "// Minimal synthetic control module.\n", "utf8");

    const worldDir = join(dataDir, "Data", "worlds", controlWorldId);
    mkdirSync(worldDir, { recursive: true });
    writeFileSync(
      join(worldDir, "world.json"),
      `${JSON.stringify(
        {
          id: controlWorldId,
          title: "Core-Only Control World",
          description: "Disposable core-only control world.",
          system: controlSysId,
          coreVersion,
          compatibility: { minimum: String(generation), verified: String(generation) },
          systemVersion: "0.0.1",
          resetKeys: false,
          safeMode: false
        },
        null,
        2
      )}\n`,
      "utf8"
    );

    const port = await allocateEphemeralPort();
    server = await startFoundryServer({
      foundryAppPath: resolvedApp,
      dataDir,
      worldId: controlWorldId,
      port,
      startupTimeoutMs: 90000,
      onSpawn: ({ stop }) => {
        spawnedStop = stop;
      }
    });

    const joinCoreUser = async (page, username) => {
      await page.goto(`${server.url}/join`, { waitUntil: "domcontentloaded", timeout: 45000 });
      const select = page.locator('select[name="userId"], select[name="userid"], #join-username').first();
      await select.waitFor({ state: "visible", timeout: 15000 });
      const value = await select.evaluate((el, target) => {
        const match = [...el.options].find(o => o.textContent.trim() === target || o.value === target);
        return match ? match.value : null;
      }, username);
      if (!value) throw new Error(`Core-control user "${username}" not found on /join.`);
      await select.selectOption(value);
      const joinBtn = page.locator('button[name="join"], button[type="submit"]').first();
      await Promise.all([page.waitForURL(url => url.pathname === "/game", { timeout: 45000 }), joinBtn.click()]);
      await page.waitForFunction(() => Boolean(globalThis.game?.ready), null, { timeout: 45000 });
    };

    gcCtx = await createFoundryClientContext(browser, {
      baseUrl: server.url,
      noCanvas: false,
      viewport: { width: 1280, height: 720 }
    });
    attachErrorCollectors(gcCtx.page, "CoreControl-GC", report);
    await joinCoreUser(gcCtx.page, "Gamemaster");

    const seededIds = await gcCtx.page.evaluate(async () => {
      const actorMarker = "CORE_CONTROL_NO_OWN_ACTOR_MARKER_9142";
      const itemMarker = "CORE_CONTROL_NO_OWN_ITEM_MARKER_9143";
      const hiddenTokActorMarker = "CORE_CONTROL_HIDDEN_TOK_ACTOR_MARKER_9144";
      const player = await globalThis.User.create({ name: "ControlPlayer", role: 1 });
      const hiddenActor = await globalThis.Actor.create({
        name: "Control Hidden Actor",
        type: "base",
        ownership: { default: 0 },
        flags: { "core-control": { marker: actorMarker } },
        items: [{ name: "Control Hidden Item", type: "base", flags: { "core-control": { marker: itemMarker } } }]
      });
      const hiddenTokActor = await globalThis.Actor.create({
        name: "Control Hidden Token Actor",
        type: "base",
        ownership: { default: 0 },
        flags: { "core-control": { marker: hiddenTokActorMarker } }
      });
      const scene = await globalThis.Scene.create({
        name: "Control Scene",
        active: true,
        width: 1000,
        height: 1000,
        grid: { size: 100 }
      });
      const [hiddenToken] = await scene.createEmbeddedDocuments("Token", [
        {
          name: "Control Hidden Token",
          actorId: hiddenTokActor.id,
          actorLink: false,
          hidden: true,
          x: 200,
          y: 200
        }
      ]);
      const gmWhisper = await globalThis.ChatMessage.create({
        content: "Control GM-only whisper",
        whisper: [globalThis.game.user.id]
      });
      return {
        playerId: player.id,
        hiddenActorId: hiddenActor.id,
        hiddenTokActorId: hiddenTokActor.id,
        sceneId: scene.id,
        hiddenTokenId: hiddenToken.id,
        gmWhisperId: gmWhisper.id,
        actorMarker,
        itemMarker,
        hiddenTokActorMarker
      };
    });

    plCtx = await createFoundryClientContext(browser, {
      baseUrl: server.url,
      noCanvas: true,
      viewport: { width: 1280, height: 720 }
    });
    attachErrorCollectors(plCtx.page, "CoreControl-Player", report);
    await joinCoreUser(plCtx.page, "ControlPlayer");

    const baseline = await plCtx.page.evaluate(ids => {
      const g = globalThis.game;
      const hiddenActor = g.actors.get(ids.hiddenActorId);
      const hiddenTokActor = g.actors.get(ids.hiddenTokActorId);
      const scene = g.scenes.get(ids.sceneId);
      const hiddenToken = scene?.tokens?.get(ids.hiddenTokenId) ?? null;
      const gmWhisper = g.messages.get(ids.gmWhisperId);
      const actorRaw = hiddenActor ? JSON.stringify(hiddenActor.toObject()) : "";
      const tokActorRaw = hiddenTokActor ? JSON.stringify(hiddenTokActor.toObject()) : "";
      return {
        ready: Boolean(g.ready),
        coreVersion: g.version,
        replicatesNoneOwnershipActorStub: Boolean(hiddenActor),
        noneOwnershipActorKeys: hiddenActor ? Object.keys(hiddenActor.toObject()) : [],
        noneOwnershipActorMarkerReadable: actorRaw.includes(ids.actorMarker),
        noneOwnershipActorItemMarkerReadable: actorRaw.includes(ids.itemMarker),
        hiddenTokenPresentOnPlayerClient: Boolean(hiddenToken),
        hiddenTokenActorMarkerReadable: tokActorRaw.includes(ids.hiddenTokActorMarker),
        replicatesGmWhisperToNonRecipient: Boolean(gmWhisper),
        gmWhisperContentVisible: gmWhisper ? Boolean(gmWhisper.isContentVisible) : null,
        gmWhisperHasContentOnClient: gmWhisper ? Boolean(gmWhisper.content) : null
      };
    }, seededIds);

    return baseline;
  } finally {
    await cleanupControl();
    onRegisterCleanup?.(null);
  }
}

/**
 * Manage the full lifecycle of a disposable Foundry v14 server + isolated data directory.
 * Always stops the server and deletes `dataDir` in `cleanup()`.
 */
export async function startDisposableFoundry({
  repoRoot,
  dataDir,
  foundryAppPath = null,
  worldId = ACCEPT_WORLD_ID,
  onRegisterCleanup = null
}) {
  const resolvedApp = discoverFoundryAppPath(foundryAppPath);
  if (!resolvedApp) {
    throw new Error("Foundry VTT v14 installation not found. Set FOUNDRY_APP_PATH or pass --foundry-app=<path>.");
  }
  if (!existsSync(join(repoRoot, "packs", "sample-agents"))) {
    throw new Error('Compendium packs are not built. Run "npm run build" before running live acceptance.');
  }

  // Verify built packs are not older than src/data/*.json (prevents running against stale packs after a merge).
  const maxMtimeInDir = dir => {
    if (!existsSync(dir)) return 0;
    let latest = 0;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        const sub = maxMtimeInDir(full);
        if (sub > latest) latest = sub;
      } else {
        const mt = statSync(full).mtimeMs;
        if (mt > latest) latest = mt;
      }
    }
    return latest;
  };
  const srcDataLatest = maxMtimeInDir(join(repoRoot, "src", "data"));
  const packsLatest = maxMtimeInDir(join(repoRoot, "packs"));
  if (srcDataLatest > packsLatest + 1000) {
    throw new Error(
      `Stale build: packs/ (mtime ${new Date(packsLatest).toISOString()}) is older than src/data/ (${new Date(srcDataLatest).toISOString()}). Run "npm run build" before live acceptance.`
    );
  }

  const headCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim();
  if (!headCommit || headCommit === "unknown") {
    throw new Error("Could not resolve git HEAD commit SHA for served-build verification.");
  }
  const gitDirty =
    execFileSync("git", ["status", "--porcelain"], { cwd: repoRoot, encoding: "utf8" }).trim().length > 0;
  const hashFile = filePath => createHash("sha256").update(readFileSync(filePath)).digest("hex");
  const expectedCssHash = hashFile(join(repoRoot, "styles", "spycraft2.css"));
  const expectedEntryHash = hashFile(join(repoRoot, "spycraft2.mjs"));

  // Clean any leftover isolated dataDir before staging, strictly guarded by assertSafeBenchDataDir.
  if (existsSync(dataDir)) {
    assertSafeBenchDataDir(dataDir);
    await removeDirWithRetry(dataDir);
  }
  assertSafeBenchDataDir(dataDir);

  let server = null;
  let spawnedStop = null;
  let cleaned = false;
  async function cleanup() {
    if (cleaned) return;
    cleaned = true;
    if (server) {
      try {
        await server.stop();
      } catch {}
      server = null;
      spawnedStop = null;
    } else if (spawnedStop) {
      try {
        await spawnedStop();
      } catch {}
      spawnedStop = null;
    }
    try {
      if (existsSync(dataDir)) {
        await removeDirWithRetry(dataDir, { attempts: 12, delayMs: 300 });
      }
    } catch (err) {
      console.error(`Warning: failed to delete isolated data directory ${dataDir}: ${err.message}`);
    }
  }

  onRegisterCleanup?.(cleanup);
  try {
    ensureFoundryLicense({ dataDir });
    await stageSystem({ repoRoot, dataDir, mode: "dev" });
    writeFileSync(
      join(dataDir, "Data", "systems", "spycraft2", "accept-build-meta.json"),
      JSON.stringify(
        {
          builtCommit: headCommit,
          cssSha256: expectedCssHash,
          entrySha256: expectedEntryHash,
          stagedAt: new Date().toISOString()
        },
        null,
        2
      ),
      "utf8"
    );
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
      startupTimeoutMs: 90000,
      onSpawn: ({ stop }) => {
        spawnedStop = stop;
      }
    });

    // Verify the files Foundry actually serves over HTTP match the checkout's HEAD and exact bytes.
    const metaResp = await fetch(`${server.url}/systems/spycraft2/accept-build-meta.json`);
    if (!metaResp.ok) {
      throw new Error(`Served build metadata missing from Foundry (HTTP ${metaResp.status}).`);
    }
    const servedMeta = await metaResp.json();
    const cssResp = await fetch(`${server.url}/systems/spycraft2/styles/spycraft2.css`);
    if (!cssResp.ok) {
      throw new Error(`Served CSS missing from Foundry (HTTP ${cssResp.status}).`);
    }
    const servedCssHash = createHash("sha256")
      .update(Buffer.from(await cssResp.arrayBuffer()))
      .digest("hex");
    const entryResp = await fetch(`${server.url}/systems/spycraft2/spycraft2.mjs`);
    if (!entryResp.ok) {
      throw new Error(`Served entrypoint missing from Foundry (HTTP ${entryResp.status}).`);
    }
    const servedEntryHash = createHash("sha256")
      .update(Buffer.from(await entryResp.arrayBuffer()))
      .digest("hex");
    if (
      servedMeta.builtCommit !== headCommit ||
      servedCssHash !== expectedCssHash ||
      servedEntryHash !== expectedEntryHash
    ) {
      throw new Error(
        `Served system mismatch: Foundry serves commit ${servedMeta.builtCommit} (css=${servedCssHash.slice(0, 12)}, entry=${servedEntryHash.slice(0, 12)}) vs checkout HEAD ${headCommit} (css=${expectedCssHash.slice(0, 12)}, entry=${expectedEntryHash.slice(0, 12)}). Rebuild and restart.`
      );
    }

    const foundryMeta = readFoundryVersion(resolvedApp);
    return {
      server,
      foundryAppPath: resolvedApp,
      foundryVersion: foundryMeta.version,
      builtCommit: servedMeta.builtCommit,
      gitDirty,
      worldId,
      cleanup
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
