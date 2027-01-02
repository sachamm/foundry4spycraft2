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

let defaultGmPromise = null;
let defaultLazyUIPromise = null;
let defaultNodeLazyRuntimePromise = null;
const isNodeRuntime = () => typeof globalThis.process?.versions?.node === "string";
const hasFoundryAppApi = () =>
  typeof globalThis.Actor === "function" &&
  typeof globalThis.foundry?.applications?.api?.HandlebarsApplicationMixin === "function" &&
  typeof globalThis.foundry?.applications?.sheets?.ActorSheetV2 === "function";

export async function loadGM() {
  if (gmLoader) return gmLoader();
  if (isNodeRuntime()) {
    return (defaultGmPromise ??= Promise.resolve()
      .then(() => import(new URL("./missions/gm-" + "bootstrap.mjs", import.meta.url).href))
      .catch(error => {
        defaultGmPromise = null;
        throw error;
      }));
  }
  throw new Refusal("GM bundle loader is not registered.");
}

export function setLazyUILoader(loader) {
  lazyUILoader = loader;
}

export function hasLazyUILoader() {
  return typeof lazyUILoader === "function";
}

export async function loadLazyUI() {
  if (lazyUILoader) return lazyUILoader();
  if (isNodeRuntime()) {
    if (hasFoundryAppApi()) {
      return (defaultLazyUIPromise ??= Promise.resolve()
        .then(() => import(new URL("../../sheets/lazy-" + "ui.mjs", import.meta.url).href))
        .catch(error => {
          defaultLazyUIPromise = null;
          throw error;
        }));
    }
    return (defaultNodeLazyRuntimePromise ??= Promise.all([
      import(new URL("../hud-" + "operations.mjs", import.meta.url).href),
      import(new URL("./npc-" + "play.mjs", import.meta.url).href),
      import(new URL("../vehicle-" + "play.mjs", import.meta.url).href),
      import(new URL("../remembered-" + "choices.mjs", import.meta.url).href),
      import(new URL("../damage-" + "application.mjs", import.meta.url).href),
      import(new URL("../../services/operation-" + "journal.mjs", import.meta.url).href),
      import(new URL("./console-" + "turn.mjs", import.meta.url).href),
      import(new URL("../combat-" + "actions.mjs", import.meta.url).href),
      import(new URL("../healing" + ".mjs", import.meta.url).href),
      import(new URL("../hazards" + ".mjs", import.meta.url).href)
    ])
      .then(
        ([
          hudOperations,
          npcPlay,
          vehiclePlay,
          rememberedChoices,
          damageApplication,
          operationJournal,
          consoleTurn,
          combatActions,
          healing,
          hazards
        ]) => ({
          hudOperations,
          npcPlay,
          vehiclePlay,
          rememberedChoices,
          damageApplication,
          operationJournal,
          consoleTurn,
          combatActions,
          healing,
          hazards
        })
      )
      .catch(error => {
        defaultNodeLazyRuntimePromise = null;
        throw error;
      }));
  }
  throw new Refusal("Lazy UI bundle loader is not registered.");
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
