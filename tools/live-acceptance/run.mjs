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

import { formatUsage, isHarnessSmokeMode, parseAcceptArgs, validateAcceptMode } from "./lib/cli.mjs";
import { createShutdownCoordinator } from "./lib/cleanup.mjs";
import { addCheck, createReport, writeReportFiles } from "./lib/report.mjs";
import { FIXTURE_NAMES, seedAcceptanceFixtures } from "./fixtures.mjs";
import {
  GATE1_EXPECTED_CHECK_IDS,
  recordCoreOnlyControlCheck,
  runGate1EmptyWorldChecks,
  runGate1PopulatedChecks
} from "./gates/gate1-layouts.mjs";
import { GATE2_EXPECTED_CHECK_IDS, attachRawWireCapture, runGate2PrivacyChecks } from "./gates/gate2-privacy.mjs";
import { GATE3_EXPECTED_CHECK_IDS, runGate3ConcurrencyChecks } from "./gates/gate3-concurrency.mjs";
import { GATE4_EXPECTED_CHECK_IDS, runGate4BudgetChecks } from "./gates/gate4-budgets.mjs";
import {
  launchAcceptBrowser,
  openClient,
  resetFixtureHealth,
  runCoreOnlyControlWorld,
  startDisposableFoundry
} from "./session.mjs";

const AVAILABLE_GATES = [1, 2, 3, 4];
const EXPECTED_CHECK_IDS_BY_GATE = Object.freeze({
  1: GATE1_EXPECTED_CHECK_IDS,
  2: GATE2_EXPECTED_CHECK_IDS,
  3: GATE3_EXPECTED_CHECK_IDS,
  4: GATE4_EXPECTED_CHECK_IDS
});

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
  const harnessSmoke = isHarnessSmokeMode(opts.only);
  const isFullUnfilteredRun = !harnessSmoke && opts.only.length === 0;
  const expectedCheckIds =
    !harnessSmoke && opts.only.length === 0 ? opts.gates.flatMap(g => EXPECTED_CHECK_IDS_BY_GATE[g] ?? []) : [];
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
      partial: !harnessSmoke && opts.only.length > 0,
      expectedCheckIds
    },
    gatesRequested: harnessSmoke ? [] : opts.gates
  });

  let foundry = null;
  let browser = null;

  const coordinator = createShutdownCoordinator({
    onShutdown: async getActiveCleanup => {
      if (browser) {
        await browser.close().catch(() => {});
        browser = null;
      }
      if (foundry) {
        const f = foundry;
        foundry = null;
        coordinator.registerCleanup(null);
        await f.cleanup();
      } else {
        const active = getActiveCleanup();
        coordinator.registerCleanup(null);
        if (active) await active();
      }
    }
  });

  const onSignal = sig => {
    console.error(`\nReceived ${sig}; stopping Foundry server, closing browser, and deleting isolated data dir...`);
    void coordinator.handleSignal(sig, {
      onAfterCleanup: () => writeReportFiles(outDir, report),
      onExit: code => process.exit(code)
    });
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  try {
    validateAcceptMode(opts, AVAILABLE_GATES);
    if (isFullUnfilteredRun && gitMeta.gitDirty === true) {
      throw new Error(
        "Refusing full unfiltered acceptance run on a dirty working tree. Commit or stash changes before recording full acceptance evidence."
      );
    }

    if (harnessSmoke) {
      const t0 = Date.now();
      browser = await launchAcceptBrowser({ headed: opts.headed });

      // Step 1: Run minimal synthetic core-only Foundry control world.
      coordinator.assertNotAborted("core-only control server start");
      console.log("Running core-only Foundry control world to capture replication baseline...");
      const coreControlBaseline = await runCoreOnlyControlWorld({
        browser,
        dataDir: opts.dataDir,
        foundryAppPath: opts.foundryApp,
        report,
        onRegisterCleanup: coordinator.registerCleanup
      });

      // Step 2: Start disposable Spycraft 2.0 Foundry v14 server in the isolated dataDir.
      coordinator.assertNotAborted("disposable Foundry server start");
      console.log(`Starting disposable Foundry v14 server in ${opts.dataDir}...`);
      foundry = await startDisposableFoundry({
        repoRoot: REPO_ROOT,
        dataDir: opts.dataDir,
        foundryAppPath: opts.foundryApp,
        onRegisterCleanup: coordinator.registerCleanup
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
      const { seededBaseline: _omittedBaseline, ...publicFixtures } = fixtures;
      report.fixtures = publicFixtures;
      console.log(
        `Fixtures verified: ${fixtures.sampleAgentCount} sample agents, ${fixtures.tokenCount} tokens, ${fixtures.combatantCount} combatants.`
      );

      // Step 4: Prove resetFixtureHealth restores every kind of dirtied state (including real system weapon
      // fire + reload, deleted/added items & effects, damageTrack.ignored, token & combatant flags, and combat turn)
      // to the exact seeded `toObject()` snapshot.
      const smokeProof = await gcClient.page.evaluate(async fx => {
        const g = globalThis.game;
        const ammoMod = await import("/systems/spycraft2/module/apps/ammunition-use.mjs");
        const scene = g.scenes.get(fx.scenes.tactical);
        const combat = g.combats.get(fx.combatId);
        const p1 = g.actors.get(fx.p1SampleId);
        const special = g.actors.get(fx.npcs.special);
        const unlinkedTok = [...scene.tokens].find(t => !t.actorLink && t.actor);
        const combatant = [...combat.combatants][0];
        if (!p1 || !special || !unlinkedTok?.actor || !combatant) {
          throw new Error("Missing fixture documents for resetFixtureHealth smoke proof.");
        }

        // Fire and reload a sample agent's tracked weapon through the system's own functions
        const trackedWeapon = p1.items.find(i => i.type === "weapon" && ammoMod.weaponAmmunition(i));
        if (!trackedWeapon) {
          throw new Error(`Sample agent "${p1.name}" has no tracked-ammunition weapon for smoke fire/reload proof.`);
        }
        const beforeMsgs = new Set([...g.messages.keys()]);
        const spent = await ammoMod.spendWeaponShots(trackedWeapon, 2);
        const reloaded = await ammoMod.reloadWeapon(trackedWeapon);
        if (!spent || !reloaded) {
          throw new Error(
            `Smoke fire/reload failed on "${trackedWeapon.name}" (spent=${Boolean(spent)}, reloaded=${Boolean(reloaded)}).`
          );
        }
        for (const m of [...g.messages.values()]) {
          if (!beforeMsgs.has(m.id)) await m.delete();
        }

        // Dirty NPC vitality/wounds/defense/flags + unlinked NPC damageTrack (including `ignored`)
        await special.update({
          "system.vitality.value": 1,
          "system.wounds.value": 2,
          "system.defense.misc": 7,
          "flags.spycraft2.smokeDirtyActor": true
        });
        await unlinkedTok.actor.update({
          "system.damageTrack.accumulated": 9,
          "system.damageTrack.failures": 1,
          "system.damageTrack.state": "down",
          "system.damageTrack.ignored": 2,
          "flags.spycraft2.smokeDirtyUnlinked": true
        });
        await unlinkedTok.update({ hidden: true, "flags.spycraft2.smokeDirtyToken": true });

        // Dirty Agent action dice, critical injury records, embedded Effect, and embedded Item (delete + add)
        await p1.update({
          "system.actionDice.value": 0,
          "flags.spycraft2.smokeDirtyAgent": true,
          "flags.spycraft2.criticalInjuryRolls": { smokeInj1: { id: "smokeInj1", state: "rolled" } }
        });
        await p1.createEmbeddedDocuments("ActiveEffect", [{ name: "Smoke Dirty Effect", statuses: ["shaken"] }]);
        await special.createEmbeddedDocuments("ActiveEffect", [
          { name: "Smoke Dirty Critical Injury", flags: { spycraft2: { criticalInjury: true } } }
        ]);
        const tempWeapon = special.items.find(i => i.type === "weapon");
        if (tempWeapon) await special.deleteEmbeddedDocuments("Item", [tempWeapon.id]);

        // Dirty combat round/turn and combatant initiative, hidden, defeated, and real system flags
        await combat.update({ round: 3, turn: 2 });
        await combatant.update({
          initiative: 99,
          hidden: true,
          defeated: true,
          "flags.spycraft2.actions": { half: 2 },
          "flags.spycraft2.movement": { used: 25 },
          "flags.spycraft2.readied": { active: true }
        });

        return {
          weaponName: trackedWeapon.name,
          afterFireLoaded: spent.shotsLoaded,
          afterReloadLoaded: reloaded.shotsLoaded,
          afterReloadSpare: reloaded.shotsSpare
        };
      }, fixtures);

      const tReset = Date.now();
      await resetFixtureHealth(gcClient.page, fixtures);
      const resetMs = Date.now() - tReset;

      const smokeOk = Boolean(
        coreControlBaseline?.ready &&
        fixtures.sampleAgentCount === 16 &&
        fixtures.tokenCount >= 12 &&
        fixtures.combatantCount >= 12
      );
      addCheck(report, {
        gate: "harness",
        id: "harness-smoke",
        title: "Harness startup, core-only control world, fixture seeding, verification, and full reset proof",
        status: smokeOk ? "pass" : "fail",
        reason: smokeOk ? "" : "Harness smoke preconditions were not met.",
        evidence: {
          coreControlReady: Boolean(coreControlBaseline?.ready),
          coreVersion: coreControlBaseline?.coreVersion ?? null,
          sampleAgentCount: fixtures.sampleAgentCount,
          tokenCount: fixtures.tokenCount,
          combatantCount: fixtures.combatantCount,
          resetMs,
          smokeProof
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
    } else {
      const runLiveGate1 = opts.gates.includes(1);
      const runLiveGate2 = opts.gates.includes(2);
      const runLiveGate3 = opts.gates.includes(3);
      const runLiveGate4 = opts.gates.includes(4);
      browser = await launchAcceptBrowser({ headed: opts.headed });

      // Step 1: Run minimal synthetic core-only Foundry control world for Gate 1 and Gate 2 baseline.
      let coreControlBaseline = null;
      if (runLiveGate1 || runLiveGate2) {
        coordinator.assertNotAborted("core-only control server start");
        console.log("Running core-only Foundry control world to capture replication baseline...");
        coreControlBaseline = await runCoreOnlyControlWorld({
          browser,
          dataDir: opts.dataDir,
          foundryAppPath: opts.foundryApp,
          report,
          onRegisterCleanup: coordinator.registerCleanup
        });
        if (runLiveGate1) {
          await recordCoreOnlyControlCheck({ coreControlBaseline, report, only: opts.only });
        }
      }

      // Step 2: Start disposable Spycraft 2.0 Foundry v14 server in the isolated dataDir.
      coordinator.assertNotAborted("disposable Foundry server start");
      console.log(`Starting disposable Foundry v14 server in ${opts.dataDir}...`);
      foundry = await startDisposableFoundry({
        repoRoot: REPO_ROOT,
        dataDir: opts.dataDir,
        foundryAppPath: opts.foundryApp,
        onRegisterCleanup: coordinator.registerCleanup
      });
      report.meta.foundryVersion = foundry.foundryVersion;
      report.meta.builtCommit = foundry.builtCommit;
      const dirtyTag = foundry.gitDirty ? " [DIRTY]" : "";
      console.log(
        `Foundry v${foundry.foundryVersion} ready at ${foundry.server.url} (served build ${foundry.builtCommit.slice(0, 8)}${dirtyTag})`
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
      let gcClient = await openClient(browser, {
        baseUrl: foundry.server.url,
        username: "Gamemaster",
        clientName: FIXTURE_NAMES.gc1,
        report,
        noCanvas: false,
        viewport: { width: 1366, height: 768 }
      });

      const fixtures = await seedAcceptanceFixtures(gcClient.page, { initializeGcDice: !runLiveGate1 });
      const { seededBaseline: _omittedBaseline, ...publicFixtures } = fixtures;
      report.fixtures = publicFixtures;
      console.log(
        `Fixtures verified: ${fixtures.sampleAgentCount} sample agents, ${fixtures.tokenCount} tokens, ${fixtures.combatantCount} combatants.`
      );

      const player1Client = await openClient(browser, {
        baseUrl: foundry.server.url,
        username: FIXTURE_NAMES.player1,
        clientName: FIXTURE_NAMES.player1,
        report,
        noCanvas: false,
        viewport: { width: 1366, height: 768 }
      });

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

      let player2Client = null;
      let gc2Client = null;
      if (runLiveGate2 || runLiveGate3) {
        player2Client = await openClient(browser, {
          baseUrl: foundry.server.url,
          username: FIXTURE_NAMES.player2,
          clientName: FIXTURE_NAMES.player2,
          report,
          noCanvas: false,
          viewport: { width: 1366, height: 768 }
        });
      }

      if (runLiveGate2) {
        if (runLiveGate1) {
          await resetFixtureHealth(gcClient.page, fixtures, {
            extraPages: [player1Client.page, player2Client.page]
          });
        }
        const p1Wire = await attachRawWireCapture(player1Client.cdp);
        const p2Wire = await attachRawWireCapture(player2Client.cdp);
        try {
          console.log("Running Gate 2 wire privacy checks...");
          await runGate2PrivacyChecks({
            gcPage: gcClient.page,
            player1Client,
            player2Client,
            player1Wire: p1Wire,
            player2Wire: p2Wire,
            fixtures,
            coreControlBaseline,
            report,
            only: opts.only
          });
        } finally {
          p1Wire.detach();
          p2Wire.detach();
        }
      }

      if (runLiveGate3) {
        gc2Client = await openClient(browser, {
          baseUrl: foundry.server.url,
          username: FIXTURE_NAMES.gc2,
          clientName: FIXTURE_NAMES.gc2,
          report,
          noCanvas: false,
          viewport: { width: 1366, height: 768 }
        });
        if (runLiveGate1 || runLiveGate2) {
          await resetFixtureHealth(gcClient.page, fixtures, {
            extraPages: [player1Client.page, player2Client.page, gc2Client.page]
          });
        }
        console.log("Running Gate 3 concurrency & recovery checks...");
        const updatedGcs = await runGate3ConcurrencyChecks({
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
        gcClient = updatedGcs.gcClient;
        gc2Client = updatedGcs.gc2Client;
      }

      if (runLiveGate4) {
        if (gc2Client) {
          await gc2Client.context.close().catch(() => {});
          gc2Client = null;
        }
        if (player2Client) {
          await player2Client.context.close().catch(() => {});
          player2Client = null;
        }
        let becameLead = false;
        for (let i = 0; i < 50; i++) {
          becameLead = await gcClient.page.evaluate(async () => {
            const { isLeadGM } = await import("/systems/spycraft2/module/writers.mjs");
            return isLeadGM() === true;
          });
          if (becameLead) break;
          await gcClient.page.waitForTimeout(200);
        }
        if (!becameLead) {
          throw new Error("GC1 did not become lead GM after closing GC2 before Gate 4.");
        }
        if (runLiveGate1 || runLiveGate2 || runLiveGate3) {
          await resetFixtureHealth(gcClient.page, fixtures, { extraPages: [player1Client.page] });
        }
        console.log("Running Gate 4 interaction accounting checks...");
        await runGate4BudgetChecks({
          gcPage: gcClient.page,
          player1Page: player1Client.page,
          fixtures,
          report,
          only: opts.only
        });
      }

      if (gc2Client) await gc2Client.context.close().catch(() => {});
      if (player2Client) await player2Client.context.close().catch(() => {});
      await player1Client.context.close().catch(() => {});
      await gcClient.context.close().catch(() => {});

      // Any Spycraft-originated page or console error across any executed gate fails the run explicitly.
      const sc2PageErrs = (report.pageErrors ?? []).filter(e => e.spycraftOriginated);
      const sc2ConsoleErrs = (report.consoleErrors ?? []).filter(e => e.spycraftOriginated);
      if (sc2PageErrs.length > 0 || sc2ConsoleErrs.length > 0) {
        addCheck(report, {
          gate: opts.gates[0] ?? 1,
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
      gate: harnessSmoke ? "harness" : (opts.gates[0] ?? "harness"),
      id: "runner-fatal",
      title: "Live acceptance runner / fixture setup",
      status: "fail",
      reason: err?.message ?? String(err),
      evidence: { stack: String(err?.stack ?? "") }
    });
  } finally {
    try {
      await coordinator.shutdown();
    } catch (cleanupErr) {
      console.error(`Live acceptance cleanup error: ${cleanupErr?.message ?? cleanupErr}`);
      addCheck(report, {
        gate: harnessSmoke ? "harness" : (opts.gates[0] ?? "harness"),
        id: "runner-cleanup-fatal",
        title: "Live acceptance server shutdown and isolated data directory removal",
        status: "fail",
        reason: cleanupErr?.message ?? String(cleanupErr),
        evidence: { dataDir: opts.dataDir, stack: String(cleanupErr?.stack ?? "") }
      });
    }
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
