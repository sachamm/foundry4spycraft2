/**
 * Lightweight startup registration for the Token HUD and Combat Tracker palettes.
 * Registers the `conditionFavorites` client setting during `init` and defers loading `token-hud.mjs`
 * (plus `condition-palette.mjs` and `hud-operations.mjs`) until a Token HUD or active Combat Tracker renders.
 */
import { loadLazyUI } from "./gc/gm-loader.mjs";

const FAVORITE_DEFAULTS = ["flat-footed", "vulnerable", "stunned", "bleeding", "dazed"];

let hudInitialized = false;
let hudModPromise = null;
let pendingTracker = null;

function flushPendingTracker(mod) {
  if (!pendingTracker) return;
  const { app, root } = pendingTracker;
  pendingTracker = null;
  const combat = app?.viewed ?? globalThis.game?.combat;
  if (!combat?.started && !combat?.combatants?.size) return;
  const el = root?.isConnected !== false ? root : globalThis.ui?.combat?.element;
  if (el) mod.conditionPalette.mountOrderPalettes(el, combat);
}

function ensureTokenHud(actionsFor, onReady) {
  if (hudInitialized) {
    if (onReady && hudModPromise) hudModPromise.then(onReady).catch(() => null);
    return hudModPromise;
  }
  hudModPromise ??= loadLazyUI()
    .then(mod => {
      if (!hudInitialized) {
        hudInitialized = true;
        const resolved = actionsFor ?? {
          hudActionsFor: mod.actorSheet?.hudActionsFor,
          aimUnavailable: mod.actorSheet?.aimUnavailable
        };
        mod.tokenHud.installTokenHudRuntime(resolved);
        flushPendingTracker(mod);
      }
      return mod;
    })
    .catch(error => {
      hudModPromise = null;
      throw error;
    });
  if (onReady) hudModPromise.then(onReady).catch(() => null);
  return hudModPromise;
}

export function registerConditionFavoritesSetting(onChange = null) {
  game.settings.register("spycraft2", "conditionFavorites", {
    scope: "client",
    config: false,
    type: Array,
    onChange:
      onChange ??
      (() => {
        if (hudInitialized) hudModPromise?.then(mod => mod.conditionPalette.refreshPalettes()).catch(() => null);
      }),
    default: FAVORITE_DEFAULTS
  });
}

export function installTokenHud(actionsFor = null) {
  registerConditionFavoritesSetting();
  Hooks.on("renderTokenHUD", (app, root) => {
    if (hudInitialized) return;
    ensureTokenHud(actionsFor, mod => {
      if (app.rendered !== false && root?.isConnected !== false) mod.tokenHud.renderTokenHudNow?.(app, root);
    });
  });
  Hooks.on("renderCombatTracker", (app, root) => {
    const combat = app.viewed ?? game.combat;
    if (!combat?.started && !combat?.combatants?.size) return;
    // Skip hidden Combat Tracker sidebar renders during startup, but remember to mount palettes once ready.
    if (!globalThis.game?.ready && !root?.classList?.contains?.("active")) {
      pendingTracker = { app, root };
      return;
    }
    pendingTracker = null;
    if (hudInitialized) return;
    ensureTokenHud(actionsFor, mod => mod.conditionPalette.mountOrderPalettes(root, combat));
  });
  Hooks.once("spycraft2.ready", () => {
    if (!pendingTracker) return;
    const combat = pendingTracker.app?.viewed ?? globalThis.game?.combat;
    if (!combat?.started && !combat?.combatants?.size) {
      pendingTracker = null;
      return;
    }
    ensureTokenHud(actionsFor, mod => flushPendingTracker(mod));
  });
}
