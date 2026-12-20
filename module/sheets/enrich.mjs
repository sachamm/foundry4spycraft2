/**
 * Rich text on sheets and previews. Every call reads the document it belongs to the same way: secret blocks show only
 * to the document's owners, and links and roll data resolve against that document.
 *
 * Unchanged descriptions without per-render rollData are memoized in a bounded cache so repeated sheet renders do not
 * re-run Foundry's async enrichHTML pipeline on identical strings.
 * @param {string} html
 * @param {foundry.abstract.Document|null} doc the document the text belongs to
 * @param {object} [options] extra enrichHTML options, such as rollData
 * @returns {Promise<string>}
 */
const ENRICH_CACHE = new Map();
const MAX_CACHE_ENTRIES = 600;
let cachedEnrichImpl = null;

const DYNAMIC_ENRICH_RE = /\[\[|@\w+\[/;

function hasCustomEnricherMatch(raw) {
  const custom = globalThis.CONFIG?.TextEditor?.enrichers;
  if (!Array.isArray(custom) || !custom.length) return false;
  for (let i = 0; i < custom.length; i++) {
    const pattern = custom[i]?.pattern;
    if (pattern instanceof RegExp) {
      pattern.lastIndex = 0;
      if (pattern.test(raw)) {
        pattern.lastIndex = 0;
        return true;
      }
    }
  }
  return false;
}

export function enrich(html, doc, options = {}) {
  const raw = html ?? "";
  if (!raw) return Promise.resolve("");
  const impl = foundry.applications.ux.TextEditor.implementation.enrichHTML;
  // Reset cache if the runtime swapped enrichHTML (e.g., tests or shims).
  if (impl !== cachedEnrichImpl) {
    ENRICH_CACHE.clear();
    cachedEnrichImpl = impl;
  }
  const secrets = options.secrets ?? doc?.isOwner === true;
  const relativeTo = options.relativeTo ?? doc ?? undefined;
  const canCache =
    !options.rollData &&
    !DYNAMIC_ENRICH_RE.test(raw) &&
    !hasCustomEnricherMatch(raw) &&
    Object.keys(options).every(k => k === "secrets" || k === "relativeTo");
  if (canCache) {
    const key = `${relativeTo?.uuid ?? ""}\0${secrets ? 1 : 0}\0${raw}`;
    const hit = ENRICH_CACHE.get(key);
    if (hit !== undefined) return Promise.resolve(hit);
    return Promise.resolve(
      impl.call(foundry.applications.ux.TextEditor.implementation, raw, {
        secrets,
        relativeTo,
        ...options
      })
    ).then(result => {
      if (ENRICH_CACHE.size >= MAX_CACHE_ENTRIES) ENRICH_CACHE.clear();
      ENRICH_CACHE.set(key, result);
      return result;
    });
  }
  return impl.call(foundry.applications.ux.TextEditor.implementation, raw, {
    secrets,
    relativeTo,
    ...options
  });
}
