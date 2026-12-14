const cacheByEnricher = new WeakMap();
const MAX_CACHE = 1024;

function getCache(fn) {
  let cache = cacheByEnricher.get(fn);
  if (!cache) {
    cache = new Map();
    cacheByEnricher.set(fn, cache);
  }
  return cache;
}

/**
 * Rich text on sheets and previews. Every call reads the document it belongs to the same way: secret blocks show only
 * to the document's owners, and links and roll data resolve against that document.
 * @param {string} html
 * @param {foundry.abstract.Document|null} doc the document the text belongs to
 * @param {object} [options] extra enrichHTML options, such as rollData
 * @returns {Promise<string>}
 */
export function enrich(html, doc, options = {}) {
  const raw = html ?? "";
  if (!raw) return Promise.resolve("");
  const enrichFn = foundry.applications.ux.TextEditor.implementation.enrichHTML;
  const secrets = Object.hasOwn(options, "secrets") ? Boolean(options.secrets) : doc?.isOwner === true;
  const relativeTo = Object.hasOwn(options, "relativeTo") ? options.relativeTo : (doc ?? undefined);
  const hasDynamicRollData = Boolean(options.rollData) && typeof raw === "string" && raw.includes("[[");
  let extraOption = false;
  for (const k in options) {
    if (k !== "secrets" && k !== "relativeTo" && k !== "rollData") {
      extraOption = true;
      break;
    }
  }
  if (!hasDynamicRollData && !extraOption && typeof raw === "string") {
    const cache = getCache(enrichFn);
    const key = `${relativeTo?.uuid ?? ""}\0${secrets ? 1 : 0}\0${raw}`;
    const hit = cache.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    return Promise.resolve(enrichFn(raw, { secrets, relativeTo, ...options })).then(out => {
      if (cache.size >= MAX_CACHE) cache.clear();
      cache.set(key, out);
      return out;
    });
  }
  return enrichFn(raw, {
    secrets,
    relativeTo,
    ...options
  });
}
