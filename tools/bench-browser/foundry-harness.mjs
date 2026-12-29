/**
 * Disposable Foundry v14 Server & Client Harness for Mode B2 and GPU Benchmarks.
 * Uses an isolated --dataPath (<repo>/.bench-foundry-data) and live-API snapshot
 * restore (stop -> replace world dir -> start) so user Data/ and worlds are never touched.
 */
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

import { bundle, bundleCss } from "../bundle.mjs";
import {
  CHROMIUM_LAUNCH_ARGS,
  DEFAULT_VIEWPORT,
  createCdpSession,
  installSc2BenchInPage,
  launchBenchChromium
} from "./metrics.mjs";

export const DEFAULT_WORLD_ID = "spycraft2-bench";
export const BENCH_PROBE_MODULE_ID = "spycraft2-bench-probe";
export const BENCH_DATA_SENTINEL = ".spycraft2-bench-data.json";

const SOFTWARE_WEBGL_RE = /swiftshader|llvmpipe|softpipe|mesa offscreen|basic render driver|microsoft basic render/i;

/** Return true if a WebGL UNMASKED_RENDERER string indicates CPU/software emulation. */
export function isSoftwareWebGLRenderer(renderer) {
  if (!renderer || typeof renderer !== "string") return true;
  return SOFTWARE_WEBGL_RE.test(renderer);
}

/** Locate Foundry VTT resources/app directory from env or standard install paths. */
export function discoverFoundryAppPath(explicit, { allowAutoDiscover = true } = {}) {
  const envPath = process.env.FOUNDRY_APP_PATH || null;
  const preferred = explicit ?? envPath;
  const candidates = allowAutoDiscover
    ? [
        preferred,
        "C:/Program Files/Foundry Virtual Tabletop/resources/app",
        "C:/Program Files (x86)/Foundry Virtual Tabletop/resources/app",
        "/opt/foundryvtt/resources/app",
        "/usr/share/foundryvtt/resources/app",
        "/Applications/Foundry Virtual Tabletop.app/Contents/Resources/app"
      ].filter(Boolean)
    : [preferred].filter(Boolean);

  for (const candidate of candidates) {
    const abs = resolve(candidate);
    if (existsSync(join(abs, "main.mjs"))) return abs;
  }
  return null;
}

/** Locate all candidate Foundry VTT user data directories containing Config/license.json. */
export function discoverFoundryDataPaths(explicit = null) {
  const home = homedir();
  const preferred = explicit ?? process.env.FOUNDRY_DATA_PATH ?? null;
  const candidates = [
    preferred,
    process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, "FoundryVTT") : null,
    join(home, "AppData", "Local", "FoundryVTT"),
    join(home, ".local", "share", "FoundryVTT"),
    join(home, "Library", "Application Support", "FoundryVTT")
  ].filter(Boolean);

  const found = [];
  const seen = new Set();
  for (const candidate of candidates) {
    const abs = resolve(candidate);
    if (seen.has(abs)) continue;
    seen.add(abs);
    if (existsSync(join(abs, "Config", "license.json"))) found.push(abs);
  }
  return found;
}

/** Locate Foundry VTT user data directory from explicit path, FOUNDRY_DATA_PATH, or standard OS locations. */
export function discoverFoundryDataPath(explicit = null) {
  return discoverFoundryDataPaths(explicit)[0] ?? null;
}

/**
 * Guard against destructively staging or overwriting a live/non-benchmark Foundry data directory.
 * Requires `dataDir` to avoid all live Foundry user data paths and either be empty, named
 * `.bench-foundry-data`, or carry the `.spycraft2-bench-data.json` sentinel file.
 */
export function assertSafeBenchDataDir(dataDir) {
  const norm = p => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
  const abs = resolve(dataDir);
  const absKey = norm(abs);
  for (const liveDir of discoverFoundryDataPaths()) {
    if (absKey === norm(liveDir)) {
      throw new Error(`Refusing to overwrite live Foundry user data directory via --foundry-data: ${dataDir}`);
    }
  }
  const sentinelPath = join(abs, BENCH_DATA_SENTINEL);
  if (!existsSync(sentinelPath)) {
    if (existsSync(abs) && readdirSync(abs).length > 0 && basename(abs) !== ".bench-foundry-data") {
      throw new Error(
        `Refusing to stage or overwrite non-benchmark Foundry data directory (missing ${BENCH_DATA_SENTINEL} sentinel): ${dataDir}`
      );
    }
    mkdirSync(abs, { recursive: true });
    writeFileSync(
      sentinelPath,
      `${JSON.stringify({ benchmarkDataDir: true, createdAt: new Date().toISOString() }, null, 2)}\n`,
      "utf8"
    );
  }
  return abs;
}

/** Read Foundry release metadata (version, generation) from Foundry app package.json. */
export function readFoundryVersion(foundryAppPath) {
  try {
    const pkg = JSON.parse(readFileSync(join(foundryAppPath, "package.json"), "utf8"));
    return {
      version: String(pkg.version ?? "14.371"),
      generation: Number(pkg.generation ?? 14)
    };
  } catch {
    return { version: "14.371", generation: 14 };
  }
}

/** Format CLI flags for Foundry v14 main.mjs (always uses --flag=value syntax). */
export function formatFoundryCliArgs({ dataPath, port, worldId, extra = [] }) {
  const args = [`--dataPath=${resolve(dataPath)}`, `--port=${port}`, "--noupnp", "--noipdiscovery", "--noupdate"];
  if (worldId) args.push(`--world=${worldId}`);
  return [...args, ...extra];
}

/** Ensure Config/license.json exists inside the isolated .bench-foundry-data folder. */
export function ensureFoundryLicense({ dataDir, licenseSourcePath = null }) {
  assertSafeBenchDataDir(dataDir);
  const configDir = join(dataDir, "Config");
  const targetLicense = join(configDir, "license.json");
  mkdirSync(configDir, { recursive: true });
  if (existsSync(targetLicense)) return targetLicense;

  if (process.env.FOUNDRY_LICENSE_JSON) {
    writeFileSync(targetLicense, process.env.FOUNDRY_LICENSE_JSON, "utf8");
    return targetLicense;
  }

  const srcDataDir = discoverFoundryDataPath(licenseSourcePath);
  if (srcDataDir) {
    const srcLicense = join(srcDataDir, "Config", "license.json");
    if (existsSync(srcLicense)) {
      cpSync(srcLicense, targetLicense);
      return targetLicense;
    }
  }

  throw new Error(
    "Foundry license.json not found for isolated --dataPath. Set FOUNDRY_DATA_PATH or FOUNDRY_LICENSE_JSON."
  );
}

/** Remove a directory with brief retries for transient Windows file/LevelDB handle releases. */
export async function removeDirWithRetry(dirPath, { attempts = 8, delayMs = 200 } = {}) {
  for (let i = 0; i < attempts; i++) {
    try {
      rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch (err) {
      if (i === attempts - 1) throw err;
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
}

/** Stage spycraft2 system into .bench-foundry-data/Data/systems/spycraft2/ in dev or bundle mode. */
export async function stageSystem({ repoRoot, dataDir, mode = "dev" }) {
  assertSafeBenchDataDir(dataDir);
  if (mode !== "dev" && mode !== "bundle") {
    throw new Error(`Invalid system staging mode "${mode}". Expected "dev" or "bundle".`);
  }
  const sysDir = join(dataDir, "Data", "systems", "spycraft2");
  await removeDirWithRetry(sysDir);
  mkdirSync(sysDir, { recursive: true });

  const staticFiles = ["system.json", "template.json"];
  for (const file of staticFiles) {
    const src = join(repoRoot, file);
    if (existsSync(src)) cpSync(src, join(sysDir, file));
  }

  const staticDirs = ["lang", "assets", "templates", "styles", "packs"];
  for (const dir of staticDirs) {
    const src = join(repoRoot, dir);
    if (!existsSync(src)) continue;
    cpSync(src, join(sysDir, dir), { recursive: true });
  }

  if (!existsSync(join(sysDir, "packs")) || !existsSync(join(repoRoot, "packs"))) {
    throw new Error('Compendium packs are missing. Run "npm run build" before Mode B2.');
  }

  if (mode === "dev") {
    cpSync(join(repoRoot, "spycraft2.mjs"), join(sysDir, "spycraft2.mjs"));
    cpSync(join(repoRoot, "module"), join(sysDir, "module"), { recursive: true });
  } else {
    await bundle({ write: true, outfile: join(sysDir, "spycraft2.mjs") });
    await bundleCss({ write: true, outfile: join(sysDir, "styles", "spycraft2.bundle.css") });
    const npcPackagesSrc = join(repoRoot, "module", "data", "npc-packages.json");
    if (existsSync(npcPackagesSrc)) {
      mkdirSync(join(sysDir, "module", "data"), { recursive: true });
      cpSync(npcPackagesSrc, join(sysDir, "module", "data", "npc-packages.json"));
    }
    const manifestPath = join(sysDir, "system.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    manifest.styles = ["styles/spycraft2.bundle.css"];
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  }
  return sysDir;
}

/** Stage the local-only spycraft2-bench-probe module into .bench-foundry-data/Data/modules/. */
export async function stageBenchProbe({ repoRoot, dataDir }) {
  assertSafeBenchDataDir(dataDir);
  const probeSrc = join(repoRoot, "tools", "bench-browser", "bench-probe");
  const probeDst = join(dataDir, "Data", "modules", BENCH_PROBE_MODULE_ID);
  await removeDirWithRetry(probeDst);
  mkdirSync(probeDst, { recursive: true });
  cpSync(probeSrc, probeDst, { recursive: true });
  return probeDst;
}

/** Ensure worlds/<worldId>/world.json exists and matches the installed Foundry version. */
export function ensureWorldManifest({
  repoRoot,
  dataDir,
  foundryAppPath,
  worldId = DEFAULT_WORLD_ID,
  title = "Spycraft 2.0 Benchmark World"
}) {
  const worldDir = join(dataDir, "Data", "worlds", worldId);
  mkdirSync(worldDir, { recursive: true });
  const manifestPath = join(worldDir, "world.json");
  const { version: coreVersion, generation } = readFoundryVersion(foundryAppPath);
  const sysPkg = JSON.parse(readFileSync(join(repoRoot, "system.json"), "utf8"));

  const manifest = {
    id: worldId,
    title,
    description: "Disposable benchmark world managed by tools/bench-browser.",
    system: sysPkg.id ?? "spycraft2",
    coreVersion,
    compatibility: {
      minimum: String(generation),
      verified: String(generation)
    },
    systemVersion: String(sysPkg.version ?? "0.9.0"),
    resetKeys: false,
    safeMode: false
  };
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return worldDir;
}

/** Return clean snapshot storage path outside Data/worlds/ so Foundry ignores it during world discovery. */
export function worldSnapshotDir(dataDir, worldId = DEFAULT_WORLD_ID) {
  return join(dataDir, "Data", "snapshots", worldId);
}

function collectFilesWithExt(dirAbs, relPrefix, ext, out) {
  if (!existsSync(dirAbs)) return;
  for (const entry of readdirSync(dirAbs, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = `${relPrefix}/${entry.name}`;
    const full = join(dirAbs, entry.name);
    if (entry.isDirectory()) collectFilesWithExt(full, rel, ext, out);
    else if (entry.isFile() && entry.name.endsWith(ext)) out.push(rel);
  }
}

/** Compute SHA-256 hash of system manifests, schema models, compendium JSON sources, fixtures, and seeder inputs. */
export function computeSnapshotInputsHash(repoRoot) {
  const hash = createHash("sha256");
  const candidates = [
    "system.json",
    "template.json",
    join("tools", "bench-browser", "seed-world.mjs"),
    join("tools", "bench", "fixtures.mjs")
  ];
  collectFilesWithExt(join(repoRoot, "module", "data"), "module/data", ".mjs", candidates);
  collectFilesWithExt(join(repoRoot, "src", "data"), "src/data", ".json", candidates);
  for (const rel of candidates) {
    const abs = join(repoRoot, rel);
    if (!existsSync(abs)) continue;
    hash.update(rel.replace(/\\/g, "/"));
    hash.update("\0");
    hash.update(readFileSync(abs));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** Compute current Foundry + system version + schema/seed inputs signature for snapshot staleness checks. */
export function expectedSnapshotMeta({ repoRoot, foundryAppPath }) {
  const { version: foundryVersion } = foundryAppPath ? readFoundryVersion(foundryAppPath) : { version: null };
  const sysPkg = JSON.parse(readFileSync(join(repoRoot, "system.json"), "utf8"));
  return {
    foundryVersion: foundryVersion ?? null,
    systemVersion: String(sysPkg.version ?? "0.9.0"),
    inputsHash: computeSnapshotInputsHash(repoRoot)
  };
}

/** Check whether a saved snapshot exists and matches current Foundry, system version, and schema/seed inputs. */
export function isSnapshotCurrent({ repoRoot, foundryAppPath, dataDir, worldId = DEFAULT_WORLD_ID }) {
  const snapDir = worldSnapshotDir(dataDir, worldId);
  const metaPath = join(snapDir, "snapshot-meta.json");
  if (!existsSync(snapDir) || !existsSync(metaPath)) return false;
  try {
    const saved = JSON.parse(readFileSync(metaPath, "utf8"));
    const expected = expectedSnapshotMeta({ repoRoot, foundryAppPath });
    return (
      saved.systemVersion === expected.systemVersion &&
      saved.foundryVersion === expected.foundryVersion &&
      saved.inputsHash === expected.inputsHash
    );
  } catch {
    return false;
  }
}

/** Snapshot a clean, stopped world directory outside Data/worlds/. */
export async function saveWorldSnapshot(dataDir, worldId = DEFAULT_WORLD_ID, meta = null) {
  const src = join(dataDir, "Data", "worlds", worldId);
  const dst = worldSnapshotDir(dataDir, worldId);
  if (!existsSync(src)) throw new Error(`World directory missing for snapshot: ${src}`);
  await removeDirWithRetry(join(dataDir, "Data", "worlds", `${worldId}.snapshot`));
  mkdirSync(join(dataDir, "Data", "snapshots"), { recursive: true });
  await removeDirWithRetry(dst);
  cpSync(src, dst, { recursive: true });
  if (meta) {
    writeFileSync(join(dst, "snapshot-meta.json"), `${JSON.stringify(meta, null, 2)}\n`, "utf8");
  }
  return dst;
}

/** Replace worlds/<worldId> cleanly from its snapshot (call ONLY while Foundry is stopped). */
export async function restoreWorldSnapshot(dataDir, worldId = DEFAULT_WORLD_ID) {
  const dst = join(dataDir, "Data", "worlds", worldId);
  const src = worldSnapshotDir(dataDir, worldId);
  if (!existsSync(src)) {
    throw new Error(`World snapshot missing at ${src}. Run seedBenchmarkWorld() before benchmark scenarios.`);
  }
  await removeDirWithRetry(join(dataDir, "Data", "worlds", `${worldId}.snapshot`));
  await removeDirWithRetry(dst);
  cpSync(src, dst, { recursive: true, filter: p => basename(p) !== "snapshot-meta.json" });
  return dst;
}

/** Pick an unused local TCP port for Foundry. */
export function allocateEphemeralPort() {
  return new Promise((resolvePort, rejectPort) => {
    const srv = createServer();
    srv.unref();
    srv.on("error", rejectPort);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(err => (err ? rejectPort(err) : resolvePort(port)));
    });
  });
}

/** Launch a disposable Foundry v14 server against dataDir and wait until HTTP /join is ready. */
export async function startFoundryServer({
  foundryAppPath,
  dataDir,
  worldId = DEFAULT_WORLD_ID,
  port = 0,
  startupTimeoutMs = 90000,
  onSpawn = null
}) {
  if (!foundryAppPath || !existsSync(join(foundryAppPath, "main.mjs"))) {
    throw new Error("Foundry app path not found. Install Foundry VTT v14 or set FOUNDRY_APP_PATH.");
  }
  const chosenPort = port > 0 ? port : await allocateEphemeralPort();
  mkdirSync(dataDir, { recursive: true });
  const cliArgs = formatFoundryCliArgs({ dataPath: dataDir, port: chosenPort, worldId });
  const proc = spawn(process.execPath, [join(foundryAppPath, "main.mjs"), ...cliArgs], {
    cwd: foundryAppPath,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
    env: { ...process.env }
  });

  let stopped = false;

  async function stop() {
    if (stopped || proc.exitCode !== null) {
      stopped = true;
      await removeDirWithRetry(join(dataDir, "Config", "options.json.lock"));
      return;
    }
    await new Promise(resolveStop => {
      let done = false;
      const finishStop = () => {
        if (done) return;
        done = true;
        clearTimeout(forceTimer);
        clearTimeout(outerTimer);
        stopped = true;
        resolveStop();
      };
      const forceTimer = setTimeout(() => {
        try {
          if (process.platform === "win32") {
            spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
          } else {
            proc.kill("SIGKILL");
          }
        } catch {
          // ignore if process already ended
        }
      }, 4000);
      const outerTimer = setTimeout(finishStop, 8000);

      proc.once("exit", finishStop);

      try {
        proc.kill("SIGTERM");
      } catch {
        finishStop();
      }
    });
    // Windows TerminateProcess skips proper-lockfile's exit cleanup handler; clear lock after confirmed exit.
    await removeDirWithRetry(join(dataDir, "Config", "options.json.lock"));
  }

  // Register stop handle synchronously right after spawn, before any async work.
  // If onSpawn throws, stop the spawned child before rethrowing so it never leaks.
  try {
    onSpawn?.({ stop, proc });
  } catch (err) {
    await stop();
    throw err;
  }

  const logs = [];
  const pushLine = line => {
    if (!line.trim()) return;
    logs.push(line);
    if (logs.length > 200) logs.shift();
  };
  const createLineAppender = () => {
    let partial = "";
    return chunk => {
      const combined = partial + String(chunk);
      const parts = combined.split(/\r?\n/);
      partial = parts.pop() ?? "";
      for (const line of parts) pushLine(line);
    };
  };
  const appendStdoutLog = createLineAppender();
  const appendStderrLog = createLineAppender();

  let listenPort = chosenPort;

  const waitReady = new Promise((resolveReady, rejectReady) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      rejectReady(
        new Error(
          `Foundry server did not start within ${startupTimeoutMs}ms.\nLast logs:\n${logs.slice(-25).join("\n")}`
        )
      );
    }, startupTimeoutMs);

    let readyBuf = "";
    const onOutput = chunk => {
      const text = String(chunk);
      appendStdoutLog(text);
      readyBuf = (readyBuf + text).slice(-4096);
      const m = readyBuf.match(/Server started and listening on port (\d+)/i);
      if (m && !settled) {
        listenPort = Number(m[1]);
        settled = true;
        clearTimeout(timer);
        resolveReady();
      }
    };

    proc.stdout.on("data", onOutput);
    proc.stderr.on("data", appendStderrLog);
    proc.once("exit", (code, signal) => {
      stopped = true;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        rejectReady(
          new Error(`Foundry exited early (code=${code}, signal=${signal}).\nLast logs:\n${logs.slice(-25).join("\n")}`)
        );
      }
    });
  });

  let baseUrl;
  try {
    await waitReady;
    baseUrl = `http://127.0.0.1:${listenPort}`;

    const deadline = Date.now() + 15000;
    let joinReady = false;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`${baseUrl}/join`);
        if (res.ok || res.status === 302) {
          joinReady = true;
          break;
        }
      } catch {
        // retry until HTTP listener accepts connections
      }
      await new Promise(r => setTimeout(r, 150));
    }
    if (!joinReady) {
      throw new Error(`Foundry HTTP /join endpoint did not become ready at ${baseUrl} within 15000ms.`);
    }
  } catch (err) {
    await stop().catch(() => {});
    throw err;
  }

  return { port: listenPort, url: baseUrl, proc, logs, stop };
}

/** Build Playwright storageState seeding Foundry client-scoped localStorage settings. */
export function buildFoundryStorageState(origin, { noCanvas = true, maxFPS = 60, performanceMode = 0 } = {}) {
  return {
    cookies: [],
    origins: [
      {
        origin,
        localStorage: [
          { name: "core.noCanvas", value: JSON.stringify(Boolean(noCanvas)) },
          { name: "core.maxFPS", value: JSON.stringify(Number(maxFPS)) },
          { name: "core.performanceMode", value: JSON.stringify(Number(performanceMode)) },
          { name: "core.tourProgress", value: JSON.stringify({}) }
        ]
      }
    ]
  };
}

/** Launch Playwright Chromium tailored for B2 headless or GPU headed mode. */
export async function launchChromiumForFoundry(chromium, { headed = false, gpu = false } = {}) {
  const args = gpu
    ? [
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--window-size=1366,768",
        "--window-position=40,40",
        "--enable-gpu-rasterization",
        "--ignore-gpu-blocklist"
      ]
    : [...CHROMIUM_LAUNCH_ARGS];

  return launchBenchChromium(chromium, {
    headless: !headed && !gpu,
    args
  });
}

/** Join an active Foundry world from /join by selecting username (option text or userId). */
export async function joinWorldAsUser(page, { baseUrl, username, timeoutMs = 45000 }) {
  await page.goto(`${baseUrl}/join`, { waitUntil: "domcontentloaded", timeout: timeoutMs });

  const select = page.locator('select[name="userId"], select[name="userid"], #join-username').first();
  await select.waitFor({ state: "visible", timeout: 15000 });

  const selection = await select.evaluate((el, target) => {
    const opts = [...el.options];
    const match = opts.find(o => o.textContent.trim() === target || o.value === target);
    return {
      value: match ? match.value : null,
      available: opts.filter(o => o.value).map(o => o.textContent.trim() || o.value)
    };
  }, username);

  if (!selection.value) {
    throw new Error(
      `User "${username}" not found on /join select menu (available: ${selection.available.join(", ") || "none"}).`
    );
  }
  await select.selectOption(selection.value);

  const joinBtn = page.locator('button[name="join"], button[type="submit"]').first();
  await Promise.all([page.waitForURL(url => url.pathname === "/game", { timeout: timeoutMs }), joinBtn.click()]);

  await page.waitForFunction(() => Boolean(globalThis.game?.ready && globalThis.Hooks), null, { timeout: timeoutMs });
  const activeUserName = await page.evaluate(() => globalThis.game?.user?.name ?? null);
  if (activeUserName !== username) {
    throw new Error(`Expected joined Foundry user "${username}", got "${activeUserName}".`);
  }
  await page.evaluate(
    waitMs =>
      new Promise((resolveReady, rejectReady) => {
        if (globalThis.__SC2_BENCH__?.getStats?.()?.lifecycleMs?.["spycraft2.ready"]) return resolveReady();
        let done = false;
        const finish = err => {
          if (done) return;
          done = true;
          clearTimeout(quickTimer);
          clearTimeout(hardTimer);
          if (err) rejectReady(err);
          else resolveReady();
        };
        const quickTimer =
          globalThis.game?.spycraft2 && !globalThis.game?.world?.needsMigration
            ? setTimeout(() => finish(), 5000)
            : null;
        const hardTimer = setTimeout(() => {
          if (globalThis.game?.spycraft2) finish();
          else finish(new Error(`Timed out waiting for spycraft2.ready after ${waitMs}ms`));
        }, waitMs);
        globalThis.Hooks.once("spycraft2.ready", () => finish());
      }),
    timeoutMs
  );
}

/** Create a clean Chromium context configured for Foundry with client settings and bench probe helpers. */
export async function createFoundryClientContext(
  browser,
  {
    baseUrl,
    noCanvas = true,
    maxFPS = 60,
    performanceMode = 0,
    viewport = DEFAULT_VIEWPORT,
    disableCache = false,
    latencyMs = 0
  }
) {
  const origin = new URL(baseUrl).origin;
  const storageState = buildFoundryStorageState(origin, { noCanvas, maxFPS, performanceMode });
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: 1,
    storageState
  });
  const page = await context.newPage();
  const cdpSession = await createCdpSession(page);

  await cdpSession.cdp.send("Page.enable");
  await cdpSession.cdp.send("Network.enable");
  if (disableCache) await cdpSession.setCacheDisabled(true);
  if (latencyMs > 0) await cdpSession.setNetworkConditions({ latency: latencyMs });

  await page.addInitScript(installSc2BenchInPage);

  // Ensure initial localStorage mirrors desired settings without clobbering explicit runtime toggles.
  await page.addInitScript(
    settings => {
      try {
        for (const [k, v] of Object.entries(settings)) {
          if (window.localStorage.getItem(k) === null) {
            window.localStorage.setItem(k, JSON.stringify(v));
          }
        }
      } catch {
        // Ignore non-origin pages
      }
    },
    {
      "core.noCanvas": Boolean(noCanvas),
      "core.maxFPS": Number(maxFPS),
      "core.performanceMode": Number(performanceMode),
      "core.tourProgress": {}
    }
  );

  return { context, page, cdp: cdpSession };
}
