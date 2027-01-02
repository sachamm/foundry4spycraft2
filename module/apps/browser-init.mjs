/**
 * Lightweight Compendium Browser settings and pack-index invalidation state so startup registers settings and
 * hooks without pulling the full `browser.mjs` UI into the eager bundle.
 */

/** Client setting remembering the browser's "Equip / Ready on add" toggle. */
export const BROWSER_EQUIP_ON_ADD_SETTING = "browserEquipOnAdd";

export const packRevisions = new Map();
const registeredHooks = new WeakSet();
const onInvalidateCallbacks = new Set();
let globalIndexGeneration = 0;

export const getGlobalIndexGeneration = () => globalIndexGeneration;

export function onBrowserCacheInvalidated(fn) {
  onInvalidateCallbacks.add(fn);
}

export function packIdOf(pack) {
  return typeof pack === "string" ? pack : (pack?.collection ?? pack?.metadata?.id ?? "");
}

/** Register the browser's client-scoped preferences. */
export function registerBrowserSettings() {
  if (typeof globalThis.game?.settings?.register !== "function") return false;
  globalThis.game.settings.register("spycraft2", BROWSER_EQUIP_ON_ADD_SETTING, {
    scope: "client",
    config: false,
    type: Boolean,
    default: false
  });
  return true;
}

/** Invalidate cached compendium index entries for one pack ID, or for all packs when omitted. */
export function invalidateBrowserIndexCache(packId = null) {
  if (packId) {
    packRevisions.set(packId, (packRevisions.get(packId) ?? 0) + 1);
  } else {
    globalIndexGeneration += 1;
    packRevisions.clear();
  }
  for (const fn of onInvalidateCallbacks) fn(packId);
}

/** Register Foundry hooks that invalidate cached pack indexes whenever a pack or its documents change. */
export function registerBrowserIndexHooks() {
  const hooks = globalThis.Hooks;
  if (!hooks || typeof hooks.on !== "function" || registeredHooks.has(hooks)) return false;
  registeredHooks.add(hooks);
  const onPack = pack => invalidateBrowserIndexCache(packIdOf(pack) || null);
  const onPackDoc = (doc, ...rest) => {
    const opts = rest.find(arg => arg && typeof arg === "object" && "pack" in arg);
    const id = doc?.pack ?? opts?.pack ?? "";
    if (id) invalidateBrowserIndexCache(id);
  };
  for (const hook of ["updateCompendium", "deleteCompendium", "createCompendium"]) hooks.on(hook, onPack);
  for (const hook of ["createItem", "updateItem", "deleteItem"]) hooks.on(hook, onPackDoc);
  return true;
}
