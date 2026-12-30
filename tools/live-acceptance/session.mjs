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
import { createOnceCleanup } from "./lib/cleanup.mjs";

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
  return { ...client, ...consoleTracker, username, clientName };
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
 * Foundry metadata fields excluded when comparing full `toObject()` snapshots after `resetFixtureHealth`.
 * Only core Foundry bookkeeping fields that Foundry itself updates on every write belong here:
 * - `_stats`: core document modification metadata.
 * - `_regions`: Foundry v14 core-managed Token region-membership cache recomputed asynchronously
 *   after Token writes (actual Token coordinates and Region documents are compared directly).
 */
export const IGNORED_RESET_FIELDS = Object.freeze(["_stats", "_regions"]);

/**
 * Restore all fixture actors (world and unlinked token actors, with embedded items and effects),
 * tokens, combatants, and combat round/turn to their exact seeded `toObject()` snapshots using
 * Foundry v14 record-patch operators, then verify complete source equality (failing on any diff).
 */
export async function resetFixtureHealth(page, fixtures, { extraPages = [] } = {}) {
  const result = await page.evaluate(
    async ({ fx, ignoredFields }) => {
      const g = globalThis.game;
      const { recordReplacementPatch, replacementEntry } =
        await import("/systems/spycraft2/module/rules/record-patch.mjs");
      const rememberedMod = await import("/systems/spycraft2/module/apps/remembered-choices.mjs").catch(() => null);
      const ignored = new Set(ignoredFields);

      const canonicalize = (value, extraIgnored = null) => {
        if (value === null || typeof value !== "object") return value;
        if (Array.isArray(value)) return value.map(v => canonicalize(v));
        const out = {};
        for (const k of Object.keys(value).sort()) {
          if (ignored.has(k) || extraIgnored?.has(k)) continue;
          out[k] = canonicalize(value[k]);
        }
        return out;
      };
      const canonStr = (value, extraIgnored = null) => JSON.stringify(canonicalize(value, extraIgnored));

      const sortById = list => [...(list ?? [])].sort((a, b) => String(a._id ?? "").localeCompare(String(b._id ?? "")));

      const canonActor = obj => {
        const clean = canonicalize(obj);
        if (Array.isArray(clean.items)) clean.items = sortById(clean.items);
        if (Array.isArray(clean.effects)) clean.effects = sortById(clean.effects);
        return JSON.stringify(clean);
      };

      const patchField = (key, targetVal, curVal) => {
        if (key === "ownership") {
          return Object.fromEntries([replacementEntry("ownership", structuredClone(targetVal))]);
        }
        return recordReplacementPatch(key, targetVal, curVal);
      };

      const findFirstDiff = (cur, target, path = "") => {
        const a = canonicalize(cur);
        const b = canonicalize(target);
        if (JSON.stringify(a) === JSON.stringify(b)) return null;
        if (Array.isArray(a) && Array.isArray(b)) {
          if (a.length !== b.length) return `${path}.length: ${a.length} != ${b.length}`;
          for (let i = 0; i < a.length; i++) {
            const sub = findFirstDiff(a[i], b[i], `${path}[${i}]`);
            if (sub) return sub;
          }
          return `${path}: array differs`;
        }
        if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) || Array.isArray(b)) {
          return `${path || "<root>"}: ${JSON.stringify(a)?.slice(0, 120)} != ${JSON.stringify(b)?.slice(0, 120)}`;
        }
        const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
        for (const k of [...keys].sort()) {
          const sub = findFirstDiff(a[k], b[k], path ? `${path}.${k}` : k);
          if (sub) return sub;
        }
        return `${path}: differs`;
      };

      const restoreEmbeddedCollection = async (doc, docName, propName, targetList = []) => {
        const currentDocs = [...(doc[propName] ?? [])];
        const targetById = new Map(targetList.map(entry => [entry._id, entry]));
        const currentById = new Map(currentDocs.map(d => [d.id, d]));

        const toDelete = currentDocs.filter(d => !targetById.has(d.id)).map(d => d.id);
        if (toDelete.length) await doc.deleteEmbeddedDocuments(docName, toDelete);

        const toCreate = targetList.filter(entry => !currentById.has(entry._id)).map(entry => structuredClone(entry));
        if (toCreate.length) await doc.createEmbeddedDocuments(docName, toCreate, { keepId: true });

        const toUpdate = [];
        for (const target of targetList) {
          const cur = doc[propName]?.get?.(target._id);
          if (!cur) continue;
          const curObj = cur.toObject();
          if (canonStr(curObj) === canonStr(target)) continue;
          const patch = { _id: target._id };
          const allKeys = new Set([...Object.keys(target), ...Object.keys(curObj)]);
          for (const key of allKeys) {
            if (key === "_id" || ignored.has(key)) continue;
            if (canonStr(curObj[key]) !== canonStr(target[key])) {
              Object.assign(patch, patchField(key, target[key], curObj[key]));
            }
          }
          if (Object.keys(patch).length > 1) toUpdate.push(patch);
        }
        if (toUpdate.length) await doc.updateEmbeddedDocuments(docName, toUpdate);
      };

      const waitForResourceLockClear = async actor => {
        for (let i = 0; i < 40; i++) {
          const hasLock = [...(actor?.items ?? [])].some(
            item => item.id === "sc2ResourceLock1" || item.flags?.spycraft2?.resourceLock || /^sc2Dm/.test(item.id)
          );
          if (!hasLock) return;
          await new Promise(r => setTimeout(r, 50));
        }
      };

      const restoreActor = async (actor, targetObj) => {
        if (!actor || !targetObj) return;
        await waitForResourceLockClear(actor);
        if (canonActor(actor.toObject()) === canonActor(targetObj)) return;

        await restoreEmbeddedCollection(actor, "Item", "items", targetObj.items ?? []);
        await restoreEmbeddedCollection(actor, "ActiveEffect", "effects", targetObj.effects ?? []);

        const curObj = actor.toObject();
        const nonFlagPatch = {};
        for (const key of Object.keys(targetObj)) {
          if (key === "_id" || key === "items" || key === "effects" || key === "flags" || ignored.has(key)) continue;
          if (canonStr(curObj[key]) !== canonStr(targetObj[key])) {
            Object.assign(nonFlagPatch, patchField(key, targetObj[key], curObj[key]));
          }
        }
        if (Object.keys(nonFlagPatch).length) await actor.update(nonFlagPatch);

        // Restore `flags` in a second pass after `system.*` updates so hook side-effects (e.g. `rollDicePaid`)
        // are also returned to the exact seeded source.
        const afterObj = actor.toObject();
        if (canonStr(afterObj.flags) !== canonStr(targetObj.flags)) {
          await actor.update(recordReplacementPatch("flags", targetObj.flags, afterObj.flags));
        }
      };

      const base = fx.seededBaseline ?? {};
      for (const [id, targetObj] of Object.entries(base.actors ?? {})) {
        await restoreActor(g.actors.get(id), targetObj);
      }

      const scene = g.scenes.get(fx.scenes?.tactical);
      const tokSkip = new Set(["delta"]);
      for (const [tokId, targetActorObj] of Object.entries(base.unlinkedActors ?? {})) {
        const tok = scene?.tokens.get(tokId);
        if (tok && !tok.actorLink && tok.actor) await restoreActor(tok.actor, targetActorObj);
      }

      const tokenUpdates = [];
      for (const [tokId, targetTokObj] of Object.entries(base.tokens ?? {})) {
        const tok = scene?.tokens.get(tokId);
        if (!tok) continue;
        const curObj = tok.toObject();
        if (canonStr(curObj, tokSkip) === canonStr(targetTokObj, tokSkip)) continue;
        const patch = { _id: tokId };
        for (const key of Object.keys(targetTokObj)) {
          if (key === "_id" || key === "delta" || ignored.has(key)) continue;
          if (canonStr(curObj[key]) !== canonStr(targetTokObj[key])) {
            Object.assign(patch, recordReplacementPatch(key, targetTokObj[key], curObj[key]));
          }
        }
        if (Object.keys(patch).length > 1) tokenUpdates.push(patch);
      }
      if (tokenUpdates.length) {
        await scene.updateEmbeddedDocuments("Token", tokenUpdates, { animate: false, teleport: true });
      }
      // Clear Foundry v14 token movement history so `_movementHistory` returns to the seeded empty array.
      for (const tokId of Object.keys(base.tokens ?? {})) {
        const tok = scene?.tokens.get(tokId);
        if (tok && tok.toObject()._movementHistory?.length > 0) {
          if (typeof tok.clearMovementHistory === "function") {
            await tok.clearMovementHistory();
          } else {
            await tok.update({ _movementHistory: [] });
          }
        }
      }

      const combat = g.combats.get(fx.combatId);
      if (combat) {
        if (base.combat && (combat.round !== base.combat.round || combat.turn !== base.combat.turn)) {
          await combat.update({ round: base.combat.round, turn: base.combat.turn });
          // Let async updateCombat hooks (fluid initiative / resource locks) settle before restoring flags.
          await new Promise(r => setTimeout(r, 300));
        }
        // Pass 1: non-flag combatant fields (`initiative`, `hidden`, `defeated`, etc.)
        const coreUpdates = [];
        for (const [cId, targetObj] of Object.entries(base.combatants ?? {})) {
          const c = combat.combatants.get(cId);
          if (!c) continue;
          const curObj = c.toObject();
          const patch = { _id: cId };
          for (const key of Object.keys(targetObj)) {
            if (key === "_id" || key === "flags" || ignored.has(key)) continue;
            if (canonStr(curObj[key]) !== canonStr(targetObj[key])) {
              Object.assign(patch, patchField(key, targetObj[key], curObj[key]));
            }
          }
          if (Object.keys(patch).length > 1) coreUpdates.push(patch);
        }
        if (coreUpdates.length) {
          await combat.updateEmbeddedDocuments("Combatant", coreUpdates);
          await new Promise(r => setTimeout(r, 200));
        }

        // Pass 2: restore combatant `flags` in a bounded settle loop so async `updateCombat` fluid-initiative hooks
        // that finish across all combatants are also cleanly restored to the seeded snapshot.
        for (let pass = 0; pass < 6; pass++) {
          for (const id of Object.keys(base.actors ?? {})) await waitForResourceLockClear(g.actors.get(id));
          for (const tokId of Object.keys(base.unlinkedActors ?? {})) {
            await waitForResourceLockClear(scene?.tokens.get(tokId)?.actor);
          }
          const flagUpdates = [];
          for (const [cId, targetObj] of Object.entries(base.combatants ?? {})) {
            const c = combat.combatants.get(cId);
            if (!c) continue;
            const curObj = c.toObject();
            if (canonStr(curObj.flags) !== canonStr(targetObj.flags)) {
              flagUpdates.push({ _id: cId, ...recordReplacementPatch("flags", targetObj.flags, curObj.flags) });
            }
          }
          if (!flagUpdates.length) break;
          await combat.updateEmbeddedDocuments("Combatant", flagUpdates);
          await new Promise(r => setTimeout(r, 250));
        }
      }

      // Re-sync any actor whose effects or flags were touched by `updateCombat` hooks (e.g. flat-footed clearing).
      for (const [id, targetObj] of Object.entries(base.actors ?? {})) {
        const actor = g.actors.get(id);
        if (actor && canonActor(actor.toObject()) !== canonActor(targetObj)) {
          await restoreActor(actor, targetObj);
        }
      }
      for (const [tokId, targetActorObj] of Object.entries(base.unlinkedActors ?? {})) {
        const tok = scene?.tokens.get(tokId);
        if (tok && !tok.actorLink && tok.actor && canonActor(tok.actor.toObject()) !== canonActor(targetActorObj)) {
          await restoreActor(tok.actor, targetActorObj);
        }
      }

      if (scene && Array.isArray(base.regions)) {
        await restoreEmbeddedCollection(scene, "Region", "regions", base.regions);
      }
      if (scene && Array.isArray(base.walls)) {
        await restoreEmbeddedCollection(scene, "Wall", "walls", base.walls);
      }
      if ("mission" in base) {
        const curMission = g.settings.get("spycraft2", "mission") ?? null;
        if (canonStr(curMission) !== canonStr(base.mission ?? null)) {
          await g.settings.set("spycraft2", "mission", structuredClone(base.mission));
        }
      }

      // Full post-reset verification against the seeded `toObject()` snapshots.
      const diffs = [];
      for (const [id, targetObj] of Object.entries(base.actors ?? {})) {
        const actor = g.actors.get(id);
        await waitForResourceLockClear(actor);
        if (!actor) diffs.push(`actor[${id}] missing after reset`);
        else if (canonActor(actor.toObject()) !== canonActor(targetObj)) {
          const detail = findFirstDiff(
            {
              ...actor.toObject(),
              items: sortById(actor.toObject().items),
              effects: sortById(actor.toObject().effects)
            },
            { ...targetObj, items: sortById(targetObj.items), effects: sortById(targetObj.effects) }
          );
          diffs.push(`actor[${id}] (${actor.name}) differs at ${detail}`);
        }
      }
      for (const [tokId, targetActorObj] of Object.entries(base.unlinkedActors ?? {})) {
        const tok = scene?.tokens.get(tokId);
        await waitForResourceLockClear(tok?.actor);
        if (!tok?.actor) diffs.push(`unlinkedActor[${tokId}] missing after reset`);
        else if (canonActor(tok.actor.toObject()) !== canonActor(targetActorObj)) {
          const detail = findFirstDiff(tok.actor.toObject(), targetActorObj);
          diffs.push(`unlinkedActor[${tokId}] (${tok.name}) differs at ${detail}`);
        }
      }
      for (const [tokId, targetTokObj] of Object.entries(base.tokens ?? {})) {
        const tok = scene?.tokens.get(tokId);
        if (!tok) diffs.push(`token[${tokId}] missing after reset`);
        else if (canonStr(tok.toObject(), tokSkip) !== canonStr(targetTokObj, tokSkip)) {
          const detail = findFirstDiff(canonicalize(tok.toObject(), tokSkip), canonicalize(targetTokObj, tokSkip));
          diffs.push(`token[${tokId}] (${tok.name}) differs at ${detail}`);
        }
      }
      if (combat && base.combat) {
        if (combat.round !== base.combat.round || combat.turn !== base.combat.turn) {
          diffs.push(
            `combat round/turn (${combat.round}/${combat.turn}) != seeded (${base.combat.round}/${base.combat.turn})`
          );
        }
        for (const [cId, targetObj] of Object.entries(base.combatants ?? {})) {
          const c = combat.combatants.get(cId);
          if (!c) diffs.push(`combatant[${cId}] missing after reset`);
          else if (canonStr(c.toObject()) !== canonStr(targetObj)) {
            const detail = findFirstDiff(c.toObject(), targetObj);
            diffs.push(`combatant[${cId}] (${c.name}) differs at ${detail}`);
          }
        }
      }
      if (scene && Array.isArray(base.regions)) {
        const curRegions = sortById([...scene.regions].map(r => canonicalize(r.toObject())));
        const seedRegions = sortById(base.regions.map(r => canonicalize(r)));
        if (JSON.stringify(curRegions) !== JSON.stringify(seedRegions)) {
          diffs.push(`tacticalScene.regions differs (${curRegions.length} vs seeded ${seedRegions.length})`);
        }
      }
      if (scene && Array.isArray(base.walls)) {
        const curWalls = sortById([...scene.walls].map(w => canonicalize(w.toObject())));
        const seedWalls = sortById(base.walls.map(w => canonicalize(w)));
        if (JSON.stringify(curWalls) !== JSON.stringify(seedWalls)) {
          diffs.push(`tacticalScene.walls differs (${curWalls.length} vs seeded ${seedWalls.length})`);
        }
      }
      if ("mission" in base) {
        const curMission = g.settings.get("spycraft2", "mission") ?? null;
        if (canonStr(curMission) !== canonStr(base.mission ?? null)) {
          const detail = findFirstDiff(canonicalize(curMission), canonicalize(base.mission ?? null));
          diffs.push(`settings.spycraft2.mission differs at ${detail}`);
        }
      }
      // Clear client-side remembered dialog choices for all fixture actors via the module's own `forgetChoices`.
      if (rememberedMod?.forgetChoices && rememberedMod?.choiceKey) {
        const allActors = [
          ...Object.keys(base.actors ?? {}).map(id => g.actors.get(id)),
          ...Object.keys(base.unlinkedActors ?? {}).map(tokId => scene?.tokens.get(tokId)?.actor)
        ].filter(Boolean);
        for (const actor of allActors) {
          for (const item of actor.items ?? []) {
            if (item.type === "weapon")
              await rememberedMod.forgetChoices(rememberedMod.choiceKey("attack", actor, item.id));
          }
          for (const skillKey of Object.keys(actor.system?.skills ?? {})) {
            await rememberedMod.forgetChoices(rememberedMod.choiceKey("skill", actor, skillKey));
          }
        }
      }
      return { ok: diffs.length === 0, diffs };
    },
    { fx: fixtures, ignoredFields: IGNORED_RESET_FIELDS }
  );

  // Clear client-side remembered choices on any additional connected client pages too.
  for (const extraPage of extraPages) {
    if (!extraPage || extraPage === page || extraPage.isClosed?.()) continue;
    await extraPage
      .evaluate(async fx => {
        const g = globalThis.game;
        const rememberedMod = await import("/systems/spycraft2/module/apps/remembered-choices.mjs").catch(() => null);
        if (!rememberedMod?.forgetChoices || !rememberedMod?.choiceKey) return;
        const base = fx.seededBaseline ?? {};
        const scene = g.scenes.get(fx.scenes?.tactical);
        const allActors = [
          ...Object.keys(base.actors ?? {}).map(id => g.actors.get(id)),
          ...Object.keys(base.unlinkedActors ?? {}).map(tokId => scene?.tokens.get(tokId)?.actor)
        ].filter(Boolean);
        for (const actor of allActors) {
          for (const item of actor.items ?? []) {
            if (item.type === "weapon")
              await rememberedMod.forgetChoices(rememberedMod.choiceKey("attack", actor, item.id));
          }
          for (const skillKey of Object.keys(actor.system?.skills ?? {})) {
            await rememberedMod.forgetChoices(rememberedMod.choiceKey("skill", actor, skillKey));
          }
        }
      }, fixtures)
      .catch(() => {});
  }

  if (!result.ok) {
    throw new Error(`resetFixtureHealth verification failed:\n- ${result.diffs.join("\n- ")}`);
  }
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
  const cleanupControl = createOnceCleanup(async () => {
    const errors = [];
    if (plCtx) {
      await plCtx.context.close().catch(() => {});
      plCtx = null;
    }
    if (gcCtx) {
      await gcCtx.context.close().catch(() => {});
      gcCtx = null;
    }
    if (server) {
      const s = server;
      server = null;
      spawnedStop = null;
      try {
        await s.stop();
      } catch (err) {
        errors.push(`failed to stop core-control Foundry server: ${err?.message ?? err}`);
      }
    } else if (spawnedStop) {
      const stopFn = spawnedStop;
      spawnedStop = null;
      try {
        await stopFn();
      } catch (err) {
        errors.push(`failed to stop spawning core-control Foundry server: ${err?.message ?? err}`);
      }
    }
    if (existsSync(dataDir)) {
      try {
        await removeDirWithRetry(dataDir, { attempts: 12, delayMs: 300 });
      } catch (err) {
        errors.push(`failed to delete core-control data directory ${dataDir}: ${err?.message ?? err}`);
      }
      if (existsSync(dataDir)) {
        errors.push(`core-control data directory still exists after cleanup (holds copied licence): ${dataDir}`);
      }
    }
    if (errors.length) {
      throw new Error(`Core-control shutdown failed (${dataDir}): ${errors.join("; ")}`);
    }
  });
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
  const cleanup = createOnceCleanup(async () => {
    const errors = [];
    if (server) {
      const s = server;
      server = null;
      spawnedStop = null;
      try {
        await s.stop();
      } catch (err) {
        errors.push(`failed to stop Foundry server: ${err?.message ?? err}`);
      }
    } else if (spawnedStop) {
      const stopFn = spawnedStop;
      spawnedStop = null;
      try {
        await stopFn();
      } catch (err) {
        errors.push(`failed to stop spawning Foundry server: ${err?.message ?? err}`);
      }
    }
    if (existsSync(dataDir)) {
      try {
        await removeDirWithRetry(dataDir, { attempts: 12, delayMs: 300 });
      } catch (err) {
        errors.push(`failed to delete isolated data directory ${dataDir}: ${err?.message ?? err}`);
      }
      if (existsSync(dataDir)) {
        errors.push(`isolated data directory still exists after cleanup (holds copied licence): ${dataDir}`);
      }
    }
    if (errors.length) {
      throw new Error(`Disposable Foundry shutdown failed (${dataDir}): ${errors.join("; ")}`);
    }
  });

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
