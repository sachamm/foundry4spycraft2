/**
 * Minimal 127.0.0.1:0 HTTP server for Mode B1 (Offline UI-Lab Browser Benchmarks).
 * Serves real repo ESM modules, stylesheets, templates, assets, and optional Foundry v14
 * `foundry2.css` so Chromium LoAF sourceURLs and Chrome Trace stack frames resolve cleanly
 * to `http://127.0.0.1:<port>/module/...` with zero about:blank or data: URLs.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

const MIME_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".hbs": "text/plain; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf"
};

const ALLOWED_STATIC_PREFIXES = [
  "module/",
  "templates/",
  "styles/",
  "assets/",
  "lang/",
  "tools/bench-browser/",
  "tools/bench/",
  "tools/lib/"
];
const ALLOWED_EXACT_PATHS = new Set(["system.json"]);

function isLoopbackHost(hostHeader = "") {
  const host = String(hostHeader).trim().toLowerCase();
  if (!host) return true;
  const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0];
  return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
}

function isAllowedStaticPath(relPath) {
  const normalized = String(relPath ?? "").replaceAll("\\", "/");
  if (ALLOWED_EXACT_PATHS.has(normalized)) return true;
  return ALLOWED_STATIC_PREFIXES.some(prefix => normalized.startsWith(prefix));
}

function safeResolve(baseDir, relPath) {
  const clean = normalize(relPath).replace(/^([/\\])+/, "");
  if (!clean || clean.includes("\0")) return null;
  const full = resolve(baseDir, clean);
  const base = resolve(baseDir);
  if (full !== base && !full.startsWith(base + sep)) return null;
  return full;
}

function listHbsTemplates(dir, rootDir) {
  const { readdirSync } = globalThis.__sc2Fs ?? {};
  if (!readdirSync || !existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...listHbsTemplates(full, rootDir));
    else if (name.endsWith(".hbs")) {
      const rel = full.slice(resolve(rootDir).length + 1).replaceAll("\\", "/");
      out.push(`systems/spycraft2/${rel}`);
    }
  }
  return out;
}

export async function createB1Server({
  repoRoot,
  harnessRoot = repoRoot,
  foundryAppPath = null,
  fixtures = null
} = {}) {
  const fsMod = await import("node:fs");
  globalThis.__sc2Fs = fsMod;

  const { systemCss } = await import(pathToFileURL(join(repoRoot, "tools", "lib", "system-css.mjs")).href);
  const bundledCss = systemCss();

  const foundryCssPath = foundryAppPath ? join(foundryAppPath, "public", "css", "foundry2.css") : null;
  const hasFoundryCss = Boolean(foundryCssPath && existsSync(foundryCssPath));
  const targetHandlebars = join(repoRoot, "node_modules", "handlebars", "dist", "handlebars.min.js");
  const handlebarsPath = existsSync(targetHandlebars)
    ? targetHandlebars
    : join(harnessRoot, "node_modules", "handlebars", "dist", "handlebars.min.js");

  const templateList = listHbsTemplates(join(repoRoot, "templates"), repoRoot);
  const fixturesJson = fixtures ? JSON.stringify(fixtures) : null;

  const labHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Spycraft 2.0 — Track B1 UI-Lab</title>
    ${hasFoundryCss ? '<link rel="stylesheet" href="/foundry/css/foundry2.css" />' : ""}
    <link rel="stylesheet" href="/styles/system.bundle.css" />
    <style>
      body.sc2-b1-body {
        margin: 0;
        padding: 12px;
        background: #101216;
        color: var(--sc2-ink, #e8e4d8);
        font: 14px/1.4 "Signika", system-ui, sans-serif;
      }
      #notifications {
        position: fixed;
        bottom: 16px;
        left: calc(50% - 240px);
        width: 480px;
        z-index: 1000;
        pointer-events: none;
      }
      #notifications .notification {
        padding: 10px 14px;
        margin-top: 6px;
        border-radius: 6px;
        background: #2b2214;
        color: #f4ebd8;
        border: 1px solid #8a6410;
      }
      #tooltip {
        position: fixed;
        z-index: 1200;
        pointer-events: none;
      }
      #sc2-b1-stage {
        position: relative;
        width: 100%;
        min-height: 700px;
      }
      #sc2-b1-stage .tab:not(.active) {
        display: none;
      }
    </style>
    <script src="/vendor/handlebars.min.js"></script>
  </head>
  <body class="theme-dark sc2-b1-body">
    <div id="interface" class="themed theme-dark">
      <div id="sc2-b1-stage"></div>
    </div>
    <div id="notifications" role="status" aria-live="polite"></div>
    <aside id="tooltip" role="tooltip"></aside>
  </body>
</html>
`;

  const send = (res, status, contentType, body) => {
    res.writeHead(status, {
      "Content-Type": contentType,
      "Cache-Control": "no-store"
    });
    res.end(body);
  };

  const server = http.createServer((req, res) => {
    try {
      if (!isLoopbackHost(req.headers.host)) {
        return send(res, 403, "text/plain; charset=utf-8", "403 Forbidden");
      }
      const rawPath = (req.url ?? "/").split("?")[0];
      let decodedRaw;
      try {
        decodedRaw = decodeURIComponent(rawPath);
      } catch {
        return send(res, 400, "text/plain; charset=utf-8", "400 Bad Request");
      }
      if (decodedRaw.includes("\0") || /(?:^|[/\\])\.\.(?:$|[/\\])/.test(decodedRaw)) {
        return send(res, 403, "text/plain; charset=utf-8", "403 Forbidden");
      }
      const pathname = new URL(decodedRaw, "http://127.0.0.1").pathname;

      if (pathname === "/lab/b1" || pathname === "/lab/b1.html") {
        return send(res, 200, "text/html; charset=utf-8", labHtml);
      }
      if (pathname === "/styles/system.bundle.css") {
        return send(res, 200, "text/css; charset=utf-8", bundledCss);
      }
      if (pathname === "/lab/templates.json") {
        return send(res, 200, "application/json; charset=utf-8", JSON.stringify(templateList));
      }
      if (pathname === "/lab/fixtures.json") {
        if (!fixturesJson) return send(res, 404, "text/plain; charset=utf-8", "404 Not Found");
        return send(res, 200, "application/json; charset=utf-8", fixturesJson);
      }
      if (pathname === "/vendor/handlebars.min.js") {
        if (!existsSync(handlebarsPath)) return send(res, 404, "text/plain; charset=utf-8", "Handlebars not found");
        return send(res, 200, "application/javascript; charset=utf-8", readFileSync(handlebarsPath));
      }
      if (pathname.startsWith("/foundry/")) {
        if (!foundryAppPath) return send(res, 404, "text/plain; charset=utf-8", "404 Not Found");
        const target = safeResolve(join(foundryAppPath, "public"), pathname.slice("/foundry/".length));
        if (!target || !existsSync(target) || !statSync(target).isFile()) {
          return send(res, 404, "text/plain; charset=utf-8", "404 Not Found");
        }
        return send(res, 200, MIME_TYPES[extname(target)] ?? "application/octet-stream", readFileSync(target));
      }

      const rel = pathname.startsWith("/systems/spycraft2/")
        ? pathname.slice("/systems/spycraft2/".length)
        : pathname.replace(/^\/+/, "");
      if (!isAllowedStaticPath(rel)) return send(res, 403, "text/plain; charset=utf-8", "403 Forbidden");
      const fileRoot = rel.startsWith("tools/bench-browser/") ? harnessRoot : repoRoot;
      const filePath = safeResolve(fileRoot, rel);
      if (!filePath) return send(res, 403, "text/plain; charset=utf-8", "403 Forbidden");
      if (!existsSync(filePath) || !statSync(filePath).isFile()) {
        return send(res, 404, "text/plain; charset=utf-8", "404 Not Found");
      }
      return send(res, 200, MIME_TYPES[extname(filePath)] ?? "application/octet-stream", readFileSync(filePath));
    } catch (err) {
      return send(res, 500, "text/plain; charset=utf-8", err?.message ?? "500 Server Error");
    }
  });

  await new Promise((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => resolveReady());
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    server,
    port: addr.port,
    baseUrl,
    url: `${baseUrl}/lab/b1`,
    hasFoundryCss,
    close: () => new Promise(resolveClose => server.close(() => resolveClose()))
  };
}
