import { readFileSync } from "node:fs";

const cache = new Map();
/** Bundle the UI helpers' relative ES imports for the isolated browser fixtures. */
export function uiModuleUrl(path) {
  const file = path instanceof URL ? path : new URL(`../../${path}`, import.meta.url);
  if (cache.has(file.href)) return cache.get(file.href);
  const source = readFileSync(file, "utf8").replace(
    /(from\s+)(["'])(\.[^"']+)\2/g,
    (_match, prefix, _quote, dependency) => prefix + JSON.stringify(uiModuleUrl(new URL(dependency, file)))
  );
  const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
  cache.set(file.href, url);
  return url;
}

const MODULE_ORIGIN = "http://spycraft-modules.test";
/**
 * Serve the system's modules to a fixture page by address, for a module with many imports. Inlining repeats every
 * shared dependency inside each module that imports it, so a wide graph becomes one address of tens of megabytes
 * and its load time swings past the test limit. Returns the function that gives a module's address.
 */
export async function serveUiModules(page) {
  await page.route(`${MODULE_ORIGIN}/**`, route => {
    const path = new URL(route.request().url()).pathname;
    if (!/^\/module\/[\w./-]+\.mjs$/.test(path) || path.includes("..")) return route.fulfill({ status: 404 });
    return route.fulfill({
      contentType: "text/javascript",
      headers: { "access-control-allow-origin": "*" },
      body: readFileSync(new URL(`../..${path}`, import.meta.url))
    });
  });
  return path => `${MODULE_ORIGIN}/${path}`;
}
