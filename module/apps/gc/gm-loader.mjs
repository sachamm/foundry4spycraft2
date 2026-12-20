/**
 * Zero-dependency lazy loader bridge for GM-only (`gm-bootstrap.mjs`) and player-UI (`lazy-ui.mjs`) chunks.
 * Registered once by `spycraft2.mjs` so startup modules (`undo.mjs`, `keybindings.mjs`, `actor-workflows.mjs`, etc.)
 * can invoke lazy helpers without creating import cycles or pulling lazy code into startup.
 */
import { Refusal } from "../../error-notices.mjs";

let gmLoader = null;
let lazyUILoader = null;
let directTodayWrite = null;
const directLazyWorkflows = new Map();

export function setGMLoader(loader) {
  gmLoader = loader;
}

export async function loadGM() {
  if (!gmLoader) throw new Refusal("GM bundle loader is not registered.");
  return gmLoader();
}

export function setLazyUILoader(loader) {
  lazyUILoader = loader;
}

export async function loadLazyUI() {
  if (!lazyUILoader) throw new Refusal("Lazy UI bundle loader is not registered.");
  return lazyUILoader();
}

export function registerTodayWrite(fn) {
  directTodayWrite = fn;
}

export async function todayWriteAsync(name, args = {}) {
  if (directTodayWrite) return directTodayWrite(name, args);
  const gm = await loadGM();
  return gm.todayWrite(name, args);
}

export function registerLazyUIWorkflows(entries) {
  for (const [name, fn] of Object.entries(entries)) directLazyWorkflows.set(name, fn);
}

export async function callLazyUIWorkflow(name, ...args) {
  const direct = directLazyWorkflows.get(name);
  if (direct) return direct(...args);
  const mod = await loadLazyUI();
  return mod[name](...args);
}
