/**
 * Lazy registry for build-time precompiled Handlebars templates.
 *
 * Registers precompiled template specs directly into `Handlebars.partials` (and `Handlebars.templateIds`) before
 * Foundry's `loadTemplates()` / `getTemplate()` runs, so Foundry finds every template already compiled in memory
 * with zero Socket.IO `template` RPCs and zero client-side `Handlebars.compile()` work.
 *
 * Falls back cleanly to Foundry's default network fetch whenever `Handlebars.template` is unavailable (e.g. Node
 * unit tests that stub Handlebars without the full runtime).
 */

import { SYSTEM_TPL_PREFIX, templateGroupFor as groupFor } from "./groups.mjs";

const groupModules = new Map();
const groupPromises = new Map();
let gcTemplates = null;

function loadGroup(group) {
  if (group === "gc" && gcTemplates) return Promise.resolve(gcTemplates);
  if (groupModules.has(group)) return Promise.resolve(groupModules.get(group));
  if (groupPromises.has(group)) return groupPromises.get(group);
  const importer =
    group === "agent"
      ? () => import("./tpl-agent.mjs")
      : group === "tabs"
        ? () => import("./tpl-tabs.mjs")
        : group === "gc"
          ? () => import("./tpl-gc.mjs")
          : () => import("./tpl-ui.mjs");
  const promise = Promise.resolve()
    .then(importer)
    .then(mod => {
      const specs = mod.TEMPLATES ?? {};
      groupModules.set(group, specs);
      return specs;
    })
    .catch(() => {
      groupPromises.delete(group);
      return null;
    });
  groupPromises.set(group, promise);
  return promise;
}

/** Allow `gm-bootstrap.mjs` to register GC template specs directly without an extra chunk fetch. */
export function registerGcTemplateSpecs(specs) {
  if (specs && typeof specs === "object") {
    gcTemplates = specs;
    groupModules.set("gc", specs);
  }
}

/** Register one precompiled template into Foundry's Handlebars partial cache if missing. */
function hydrateTemplate(hb, path, specs) {
  if (!specs || path in hb.partials) return false;
  const spec = specs[path];
  if (!spec) return false;
  try {
    const compiled = hb.template(spec);
    hb.registerPartial(path, compiled);
    if (hb.templateIds) {
      hb.templateIds[path] ??= new Set();
      hb.templateIds[path].add(path);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Synchronously register any requested templates whose group is already loaded, or asynchronously load only the
 * needed precompiled chunk(s) and register the requested paths.
 * @param {Iterable<string>} paths
 * @returns {Promise<void>}
 */
export async function ensureTemplates(paths) {
  const hb = globalThis.Handlebars;
  if (typeof hb?.template !== "function" || typeof hb?.registerPartial !== "function" || !hb.partials) return;
  const missingByGroup = new Map();
  for (const path of paths ?? []) {
    if (typeof path !== "string" || !path.startsWith(SYSTEM_TPL_PREFIX) || path in hb.partials) continue;
    const group = groupFor(path);
    const loaded = group === "gc" ? (gcTemplates ?? groupModules.get("gc")) : groupModules.get(group);
    if (loaded) {
      hydrateTemplate(hb, path, loaded);
      continue;
    }
    let list = missingByGroup.get(group);
    if (!list) {
      list = [];
      missingByGroup.set(group, list);
    }
    list.push(path);
  }
  if (!missingByGroup.size) return;
  await Promise.all(
    [...missingByGroup.entries()].map(async ([group, list]) => {
      const specs = await loadGroup(group);
      if (!specs) return;
      for (const path of list) hydrateTemplate(hb, path, specs);
    })
  );
}
