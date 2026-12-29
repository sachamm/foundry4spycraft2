#!/usr/bin/env node
/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Integrated Multi-Client Live Foundry v14 Acceptance Runner (#834).
 *
 * Usage:
 *   npm run accept:live -- [--gate=1..4] [--only=<name>] [--out=<dir>] [--headed]
 *
 * Starts a single disposable loopback Foundry v14 server at a time in an isolated data directory,
 * runs the requested acceptance gates, writes report.json and report.md into a gitignored
 * folder, and ALWAYS stops the server/browser and deletes the data directory on exit.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { formatUsage, matchesOnlyFilter, parseAcceptArgs } from "./lib/cli.mjs";
import { addCheck, createReport, writeReportFiles } from "./lib/report.mjs";
import { FIXTURE_NAMES, seedAcceptanceFixtures } from "./fixtures.mjs";
import { launchAcceptBrowser, openClient, runCoreOnlyControlWorld, startDisposableFoundry } from "./session.mjs";

const AVAILABLE_GATES = [];

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..", "..");

function readGitMetadata() {
  try {
    const gitSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
    const porcelain = execFileSync("git", ["status", "--porcelain"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
    return { gitSha, gitDirty: porcelain.length > 0 };
  } catch {
    return { gitSha: null, gitDirty: null };
  }
}

function readSystemVersion() {
  try {
    const manifest = JSON.parse(readFileSync(join(REPO_ROOT, "system.json"), "utf8"));
    return String(manifest.version ?? "unknown");
  } catch {
    return "unknown";
  }
}

function defaultOutDir() {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return resolve(REPO_ROOT, ".accept-results", stamp);
}

async function main() {
  const opts = parseAcceptArgs(process.argv.slice(2), { cwd: REPO_ROOT });
  if (opts.help) {
    console.log(formatUsage());
    return;
  }

  const outDir = opts.outDir ?? defaultOutDir();
  const gitMeta = readGitMetadata();
  const harnessSmoke = opts.only.length > 0 && opts.only.every(v => matchesOnlyFilter("harness-smoke", [v]));
  const isFullUnfilteredRun = !harnessSmoke && opts.only.length === 0;
  const report = createReport({
    meta: {
      gitSha: gitMeta.gitSha,
      gitDirty: gitMeta.gitDirty,
      systemVersion: readSystemVersion(),
      nodeVersion: process.version,
      os: process.platform,
      dataDir: opts.dataDir,
      only: opts.only,
      mode: harnessSmoke ? "harness-smoke" : "gates",
      partial: !harnessSmoke && opts.only.length > 0
    },
    gatesRequested: harnessSmoke ? [] : opts.gates
  });

  let foundry = null;
  let activeCleanup = null;
  let browser = null;
  let cleanupPromise = null;

  const cleanupAll = () => {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      if (browser) {
        await browser.close().catch(() => {});
        browser = null;
      }
      if (foundry) {
        await foundry.cleanup();
        foundry = null;
        activeCleanup = null;
      } else if (activeCleanup) {
        await activeCleanup().catch(() => {});
        activeCleanup = null;
      }
    })();
    return cleanupPromise;
  };

  const onSignal = sig => {
    console.error(`\nReceived ${sig}; stopping Foundry server, closing browser, and deleting isolated data dir...`);
    cleanupAll()
      .then(() => {
        try {
          writeReportFiles(outDir, report);
        } catch {}
      })
      .finally(() => process.exit(130));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const missingGates = harnessSmoke ? [] : opts.gates.filter(g => !AVAILABLE_GATES.includes(g));

  try {
    if (harnessSmoke && opts.explicitGates) {
      throw new Error(
        `Cannot combine --only=harness-smoke with explicit --gate=${opts.gates.join(",")}; harness-smoke does not execute gates 1–4.`
      );
    }
    if (missingGates.length > 0) {
      const avail = AVAILABLE_GATES.length ? AVAILABLE_GATES.join(", ") : "none";
      throw new Error(
        `Requested gate(s) [${missingGates.join(", ")}] are not wired in this branch yet (available gates: ${avail}). Use --only=harness-smoke to verify harness startup, core-only control, and fixtures.`
      );
    }
    if (isFullUnfilteredRun && gitMeta.gitDirty === true) {
      throw new Error(
        "Refusing full unfiltered acceptance run on a dirty working tree. Commit or stash changes before recording full acceptance evidence."
      );
    }

    if (harnessSmoke) {
      const t0 = Date.now();
      browser = await launchAcceptBrowser({ headed: opts.headed });

      // Step 1: Run minimal synthetic core-only Foundry control world.
      console.log("Running core-only Foundry control world to capture replication baseline...");
      const coreControlBaseline = await runCoreOnlyControlWorld({
        browser,
        dataDir: opts.dataDir,
        foundryAppPath: opts.foundryApp,
        report,
        onRegisterCleanup: fn => {
          activeCleanup = fn;
        }
      });

      // Step 2: Start disposable Spycraft 2.0 Foundry v14 server in the isolated dataDir.
      console.log(`Starting disposable Foundry v14 server in ${opts.dataDir}...`);
      foundry = await startDisposableFoundry({
        repoRoot: REPO_ROOT,
        dataDir: opts.dataDir,
        foundryAppPath: opts.foundryApp,
        onRegisterCleanup: fn => {
          activeCleanup = fn;
        }
      });
      report.meta.foundryVersion = foundry.foundryVersion;
      report.meta.builtCommit = foundry.builtCommit;
      const dirtyTag = foundry.gitDirty ? " [DIRTY]" : "";
      console.log(
        `Foundry v${foundry.foundryVersion} ready at ${foundry.server.url} (served build ${foundry.builtCommit.slice(0, 8)}${dirtyTag})`
      );

      // Step 3: Open GC1, seed all deterministic fixtures, and strictly verify them.
      console.log("Seeding and verifying deterministic #834 live fixtures...");
      const gcClient = await openClient(browser, {
        baseUrl: foundry.server.url,
        username: "Gamemaster",
        clientName: FIXTURE_NAMES.gc1,
        report,
        noCanvas: false,
        viewport: { width: 1366, height: 768 }
      });

      const fixtures = await seedAcceptanceFixtures(gcClient.page, { initializeGcDice: true });
      report.fixtures = fixtures;
      console.log(
        `Fixtures verified: ${fixtures.sampleAgentCount} sample agents, ${fixtures.tokenCount} tokens, ${fixtures.combatantCount} combatants.`
      );

      const smokeOk = Boolean(
        coreControlBaseline?.ready &&
        fixtures.sampleAgentCount === 16 &&
        fixtures.tokenCount >= 12 &&
        fixtures.combatantCount >= 12
      );
      addCheck(report, {
        gate: "harness",
        id: "harness-smoke",
        title: "Harness startup, core-only control world, fixture seeding, and verification",
        status: smokeOk ? "pass" : "fail",
        reason: smokeOk ? "" : "Harness smoke preconditions were not met.",
        evidence: {
          coreControlReady: Boolean(coreControlBaseline?.ready),
          coreVersion: coreControlBaseline?.coreVersion ?? null,
          sampleAgentCount: fixtures.sampleAgentCount,
          tokenCount: fixtures.tokenCount,
          combatantCount: fixtures.combatantCount
        },
        durationMs: Date.now() - t0
      });

      await gcClient.context.close().catch(() => {});

      // Any Spycraft-originated page or console error fails the run explicitly.
      const sc2PageErrs = (report.pageErrors ?? []).filter(e => e.spycraftOriginated);
      const sc2ConsoleErrs = (report.consoleErrors ?? []).filter(e => e.spycraftOriginated);
      if (sc2PageErrs.length > 0 || sc2ConsoleErrs.length > 0) {
        addCheck(report, {
          gate: "harness",
          id: "zero-spycraft-errors-all-gates",
          title: "Zero Spycraft-originated page or console errors across all executed checks",
          status: "fail",
          reason: `Observed ${sc2PageErrs.length} Spycraft page error(s) and ${sc2ConsoleErrs.length} Spycraft console error(s) across executed checks.`,
          evidence: { spycraftPageErrors: sc2PageErrs, spycraftConsoleErrors: sc2ConsoleErrs }
        });
      }
    }
  } catch (err) {
    console.error(`Live acceptance fatal error: ${err.message}`);
    addCheck(report, {
      gate: harnessSmoke ? "harness" : (opts.gates[0] ?? "harness"),
      id: "runner-fatal",
      title: "Live acceptance runner / fixture setup",
      status: "fail",
      reason: err?.message ?? String(err),
      evidence: { stack: String(err?.stack ?? "") }
    });
  } finally {
    await cleanupAll();
    const { jsonPath, mdPath, summary } = writeReportFiles(outDir, report);
    console.log("");
    console.log(`Live acceptance complete: ${summary.ok ? "PASS" : "FAIL"}`);
    console.log(
      `  Checks: ${summary.counts.pass} pass, ${summary.counts.fail} fail, ${summary.counts["not-tested"]} not-tested`
    );
    console.log(`  Spycraft errors: ${summary.spycraftPageErrors} page, ${summary.spycraftConsoleErrors} console`);
    console.log(`  JSON report: ${jsonPath}`);
    console.log(`  Markdown report: ${mdPath}`);
    if (!summary.ok) process.exitCode = 1;
  }
}

main().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
