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

import { formatUsage, parseAcceptArgs } from "./lib/cli.mjs";
import { addCheck, createReport, writeReportFiles } from "./lib/report.mjs";
import { FIXTURE_NAMES, seedAcceptanceFixtures } from "./fixtures.mjs";
import {
  recordCoreOnlyControlCheck,
  runGate1EmptyWorldChecks,
  runGate1PopulatedChecks
} from "./gates/gate1-layouts.mjs";
import { attachRawWireCapture, runGate2PrivacyChecks } from "./gates/gate2-privacy.mjs";
import { runGate3ConcurrencyChecks } from "./gates/gate3-concurrency.mjs";
import { runGate4BudgetChecks } from "./gates/gate4-budgets.mjs";
import { launchAcceptBrowser, openClient, runCoreOnlyControlWorld, startDisposableFoundry } from "./session.mjs";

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
  const report = createReport({
    meta: {
      gitSha: gitMeta.gitSha,
      gitDirty: gitMeta.gitDirty,
      systemVersion: readSystemVersion(),
      nodeVersion: process.version,
      os: process.platform,
      dataDir: opts.dataDir,
      only: opts.only
    },
    gatesRequested: opts.gates
  });

  let foundry = null;
  let activeCleanup = null;
  let browser = null;
  let shuttingDown = false;

  const cleanupAll = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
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

  const runLiveGate1 = opts.gates.includes(1);
  const runLiveGate2 = opts.gates.includes(2);
  const runLiveGate3 = opts.gates.includes(3);
  const runLiveGate4 = opts.gates.includes(4);
  const needsFoundry = runLiveGate1 || runLiveGate2 || runLiveGate3 || runLiveGate4;

  try {
    if (needsFoundry) {
      browser = await launchAcceptBrowser({ headed: opts.headed });

      // Step 1: Run minimal synthetic core-only Foundry control world when Gate 1 or Gate 2 runs.
      let coreControlBaseline = null;
      if (runLiveGate1 || runLiveGate2) {
        console.log("Running core-only Foundry control world to capture replication baseline...");
        coreControlBaseline = await runCoreOnlyControlWorld({
          browser,
          dataDir: opts.dataDir,
          foundryAppPath: opts.foundryApp,
          report,
          onRegisterCleanup: fn => {
            activeCleanup = fn;
          }
        });
        if (runLiveGate1) {
          await recordCoreOnlyControlCheck({ coreControlBaseline, report, only: opts.only });
        }
      }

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
      console.log(
        `Foundry v${foundry.foundryVersion} ready at ${foundry.server.url} (served build ${foundry.builtCommit.slice(0, 8)})`
      );

      // Gate 1 pre-seed empty-world matrix checks run before seeding the world.
      if (runLiveGate1) {
        console.log("Running Gate 1 pre-seed empty-world checks...");
        await runGate1EmptyWorldChecks({
          browser,
          baseUrl: foundry.server.url,
          report,
          only: opts.only
        });
      }

      // Open GC1, seed all deterministic fixtures, and strictly verify them immediately.
      console.log("Seeding and verifying deterministic #834 live fixtures...");
      const gcClient = await openClient(browser, {
        baseUrl: foundry.server.url,
        username: "Gamemaster",
        clientName: FIXTURE_NAMES.gc1,
        report,
        noCanvas: false,
        viewport: { width: 1366, height: 768 }
      });

      const fixtures = await seedAcceptanceFixtures(gcClient.page, { initializeGcDice: !runLiveGate1 });
      report.fixtures = fixtures;
      console.log(
        `Fixtures verified: ${fixtures.sampleAgentCount} sample agents, ${fixtures.tokenCount} tokens, ${fixtures.combatantCount} combatants.`
      );

      // Open Player1 (and Player2 for Gate 2) with raw CDP wire capture attached.
      const player1Client = await openClient(browser, {
        baseUrl: foundry.server.url,
        username: FIXTURE_NAMES.player1,
        clientName: FIXTURE_NAMES.player1,
        report,
        noCanvas: false,
        viewport: { width: 1366, height: 768 }
      });
      const player1Wire = await attachRawWireCapture(player1Client.cdp);

      let player2Client = null;
      let player2Wire = null;
      if (runLiveGate2 || runLiveGate3) {
        player2Client = await openClient(browser, {
          baseUrl: foundry.server.url,
          username: FIXTURE_NAMES.player2,
          clientName: FIXTURE_NAMES.player2,
          report,
          noCanvas: false,
          viewport: { width: 1366, height: 768 }
        });
        player2Wire = await attachRawWireCapture(player2Client.cdp);
      }

      if (runLiveGate1) {
        console.log("Running Gate 1 populated layout checks...");
        await runGate1PopulatedChecks({
          gcPage: gcClient.page,
          player1Page: player1Client.page,
          fixtures,
          report,
          outDir,
          only: opts.only
        });
      }

      if (runLiveGate2) {
        console.log("Running Gate 2 wire privacy checks...");
        await runGate2PrivacyChecks({
          gcPage: gcClient.page,
          player1Client,
          player2Client,
          player1Wire,
          player2Wire,
          fixtures,
          coreControlBaseline,
          report,
          only: opts.only
        });
      }

      if (runLiveGate4) {
        console.log("Running Gate 4 interaction budget checks...");
        await runGate4BudgetChecks({
          gcPage: gcClient.page,
          player1Page: player1Client.page,
          fixtures,
          report,
          only: opts.only
        });
      }

      let gc2Client = null;
      if (runLiveGate3) {
        // Open GC2 only when Gate 3 starts so GC1 remains sole lead GM during Gates 1, 2, and 4.
        gc2Client = await openClient(browser, {
          baseUrl: foundry.server.url,
          username: FIXTURE_NAMES.gc2,
          clientName: FIXTURE_NAMES.gc2,
          report,
          noCanvas: false,
          viewport: { width: 1366, height: 768 }
        });
        console.log("Running Gate 3 concurrency, invalidation & recovery checks...");
        const gate3Clients = await runGate3ConcurrencyChecks({
          browser,
          baseUrl: foundry.server.url,
          gcClient,
          gc2Client,
          player1Client,
          player2Client,
          fixtures,
          report,
          only: opts.only
        });
        if (gate3Clients?.gc2Client) gc2Client = gate3Clients.gc2Client;
      }

      player1Wire.detach();
      player2Wire?.detach();
      await gc2Client?.context.close().catch(() => {});
      await player2Client?.context.close().catch(() => {});
      await player1Client.context.close().catch(() => {});
      await gcClient.context.close().catch(() => {});

      // Any Spycraft-originated page or console error in any gate (1-4) fails the run explicitly.
      const sc2PageErrs = (report.pageErrors ?? []).filter(e => e.spycraftOriginated);
      const sc2ConsoleErrs = (report.consoleErrors ?? []).filter(e => e.spycraftOriginated);
      if (sc2PageErrs.length > 0 || sc2ConsoleErrs.length > 0) {
        addCheck(report, {
          gate: opts.gates.at(-1) ?? 1,
          id: "zero-spycraft-errors-all-gates",
          title: "Zero Spycraft-originated page or console errors across all executed gates",
          status: "fail",
          reason: `Observed ${sc2PageErrs.length} Spycraft page error(s) and ${sc2ConsoleErrs.length} Spycraft console error(s) across executed gates.`,
          evidence: { spycraftPageErrors: sc2PageErrs, spycraftConsoleErrors: sc2ConsoleErrs }
        });
      }
    }
  } catch (err) {
    console.error(`Live acceptance fatal error: ${err.message}`);
    addCheck(report, {
      gate: opts.gates[0] ?? 1,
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
