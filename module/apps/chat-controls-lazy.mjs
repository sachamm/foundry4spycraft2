/**
 * Lightweight startup shim for `module/apps/chat-controls.mjs`.
 * Returns immediately for non-Spycraft chat messages and loads `lazy-ui.mjs` on demand on the first Spycraft card.
 */
import { loadLazyUI } from "./gc/gm-loader.mjs";

let loadedControls = null;
const readyListeners = new Set();

export function isChatControlsLoaded() {
  return loadedControls !== null;
}

export function onChatControlsLoaded(fn) {
  if (typeof fn !== "function") return () => {};
  if (loadedControls) {
    fn(loadedControls);
    return () => {};
  }
  readyListeners.add(fn);
  return () => readyListeners.delete(fn);
}

export function registerChatControlsModule(mod) {
  loadedControls = mod;
  for (const fn of [...readyListeners]) {
    readyListeners.delete(fn);
    try {
      fn(mod);
    } catch (error) {
      console.warn("Field Agent's Handbook | Chat controls ready listener failed", error);
    }
  }
}

export function renderCheckControls(message, html, onAfterControls = null) {
  if (!message?.flags?.spycraft2?.actorUuid) {
    onAfterControls?.(message, html);
    return;
  }
  if (loadedControls) {
    loadedControls.renderCheckControls(message, html);
    onAfterControls?.(message, html);
    return;
  }
  loadLazyUI()
    .then(mod => {
      if (!loadedControls && mod?.chatControls) registerChatControlsModule(mod.chatControls);
      loadedControls?.renderCheckControls(message, html);
      onAfterControls?.(message, html);
    })
    .catch(error => {
      console.warn("Field Agent's Handbook | Chat controls failed to load", error);
      onAfterControls?.(message, html);
    });
}

export function primaryCardStep(...args) {
  if (loadedControls) return loadedControls.primaryCardStep(...args);
  return null;
}
