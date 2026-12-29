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

import { formatUsage, isHarnessSmokeMode, parseAcceptArgs } from "./lib/cli.mjs";
import { addCheck, createReport, writeReportFiles } from "./lib/report.mjs";
import { FIXTURE_NAMES, seedAcceptanceFixtures } from "./fixtures.mjs";
import {
  launchAcceptBrowser,
  openClient,
  resetFixtureHealth,
  runCoreOnlyControlWorld,
  startDisposableFoundry
} from "./session.mjs";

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
  const harnessSmoke = isHarnessSmokeMode(opts.only);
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

      // Step 4: Prove resetFixtureHealth restores every kind of dirtied state to the exact seeded snapshot.
      await gcClient.page.evaluate(async fx => {
        const g = globalThis.game;
        const scene = g.scenes.get(fx.scenes.tactical);
        const combat = g.combats.get(fx.combatId);
        const p1 = g.actors.get(fx.p1SampleId);
        const special = g.actors.get(fx.npcs.special);
        const unlinkedTok = [...scene.tokens].find(t => !t.actorLink && t.actor);
        const combatant = [...combat.combatants][0];
        if (!p1 || !special || !unlinkedTok?.actor || !combatant) {
          throw new Error("Missing fixture documents for resetFixtureHealth smoke proof.");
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

        // Dirty Agent action dice, weapon ammo, ActiveEffect, and critical injury records
        const p1Weapon = p1.items.find(i => i.type === "weapon" && i.system?.shotsLoaded != null);
        await p1.update({
          "system.actionDice.value": 0,
          "flags.spycraft2.smokeDirtyAgent": true,
          "flags.spycraft2.criticalInjuryRolls": { smokeInj1: { id: "smokeInj1", state: "rolled" } }
        });
        if (p1Weapon) {
          await p1Weapon.update({ "system.shotsLoaded": 0 });
        }
        await p1.createEmbeddedDocuments("ActiveEffect", [{ name: "Smoke Dirty Effect", statuses: ["shaken"] }]);
        await special.createEmbeddedDocuments("ActiveEffect", [
          { name: "Smoke Dirty Critical Injury", flags: { spycraft2: { criticalInjury: true } } }
        ]);

        // Dirty combatant initiative, hidden, defeated, and real system flags (`actions`, `movement`, `readied`)
        await combatant.update({
          initiative: 99,
          hidden: true,
          defeated: true,
          "flags.spycraft2.actions": { half: 2 },
          "flags.spycraft2.movement": { used: 25 },
          "flags.spycraft2.readied": { active: true }
        });
      }, fixtures);

      await resetFixtureHealth(gcClient.page, fixtures);

      const resetDiffs = await gcClient.page.evaluate(fx => {
        const g = globalThis.game;
        const diffs = [];
        const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        const checkActor = (label, actor, base) => {
          if (!actor || !base) return;
          if (base.vitalityMax != null && actor.system?.vitality?.value !== base.vitalityMax) {
            diffs.push(`${label}.vitality=${actor.system?.vitality?.value} != ${base.vitalityMax}`);
          }
          if (base.woundsMax != null && actor.system?.wounds?.value !== base.woundsMax) {
            diffs.push(`${label}.wounds=${actor.system?.wounds?.value} != ${base.woundsMax}`);
          }
          if (actor.type === "npc" && Number(actor.system?.defense?.misc ?? 0) !== base.defenseMisc) {
            diffs.push(`${label}.defense.misc=${actor.system?.defense?.misc} != ${base.defenseMisc}`);
          }
          if (actor.type === "npc" && base.damageTrack && !eq(actor.system?.damageTrack, base.damageTrack)) {
            diffs.push(
              `${label}.damageTrack=${JSON.stringify(actor.system?.damageTrack)} != ${JSON.stringify(base.damageTrack)}`
            );
          }
          if (
            actor.type === "agent" &&
            base.actionDiceValue != null &&
            actor.system?.actionDice?.value !== base.actionDiceValue
          ) {
            diffs.push(`${label}.actionDice=${actor.system?.actionDice?.value} != ${base.actionDiceValue}`);
          }
          if (!eq(actor.flags?.spycraft2 ?? {}, base.flagsSpycraft2 ?? {})) {
            diffs.push(
              `${label}.flags.spycraft2=${JSON.stringify(actor.flags?.spycraft2)} != ${JSON.stringify(base.flagsSpycraft2)}`
            );
          }
          const curEffects = [...(actor.effects ?? [])].map(e => e.id).sort();
          const baseEffects = [...(base.effectIds ?? [])].sort();
          if (!eq(curEffects, baseEffects)) {
            diffs.push(`${label}.effects=${JSON.stringify(curEffects)} != ${JSON.stringify(baseEffects)}`);
          }
          for (const [itemId, ammo] of Object.entries(base.weaponAmmo ?? {})) {
            const item = actor.items?.get?.(itemId);
            if (item && ammo?.shotsLoaded != null && item.system?.shotsLoaded !== ammo.shotsLoaded) {
              diffs.push(`${label}.weapon[${itemId}].shotsLoaded=${item.system?.shotsLoaded} != ${ammo.shotsLoaded}`);
            }
          }
        };

        for (const [id, base] of Object.entries(fx.seededBaseline?.actors ?? {})) {
          checkActor(`actor[${id}]`, g.actors.get(id), base);
        }
        const scene = g.scenes.get(fx.scenes.tactical);
        for (const [tokId, base] of Object.entries(fx.seededBaseline?.tokens ?? {})) {
          const tok = scene?.tokens.get(tokId);
          checkActor(`tokenActor[${tokId}]`, tok?.actor, base);
        }
        for (const [tokId, base] of Object.entries(fx.seededBaseline?.tokenDocs ?? {})) {
          const tok = scene?.tokens.get(tokId);
          if (!tok) continue;
          if (Boolean(tok.hidden) !== base.hidden) diffs.push(`token[${tokId}].hidden=${tok.hidden} != ${base.hidden}`);
          if (!eq(tok.flags?.spycraft2 ?? {}, base.flagsSpycraft2 ?? {})) {
            diffs.push(
              `token[${tokId}].flags.spycraft2=${JSON.stringify(tok.flags?.spycraft2)} != ${JSON.stringify(base.flagsSpycraft2)}`
            );
          }
        }
        const combat = g.combats.get(fx.combatId);
        for (const [cId, base] of Object.entries(fx.seededBaseline?.combatants ?? {})) {
          const c = combat?.combatants.get(cId);
          if (!c) continue;
          if ((c.initiative ?? null) !== base.initiative) {
            diffs.push(`combatant[${cId}].initiative=${c.initiative} != ${base.initiative}`);
          }
          if (Boolean(c.hidden) !== base.hidden) diffs.push(`combatant[${cId}].hidden=${c.hidden} != ${base.hidden}`);
          if (Boolean(c.defeated) !== base.defeated) {
            diffs.push(`combatant[${cId}].defeated=${c.defeated} != ${base.defeated}`);
          }
          if (!eq(c.flags?.spycraft2 ?? {}, base.flagsSpycraft2 ?? {})) {
            diffs.push(
              `combatant[${cId}].flags.spycraft2=${JSON.stringify(c.flags?.spycraft2)} != ${JSON.stringify(base.flagsSpycraft2)}`
            );
          }
        }
        return diffs;
      }, fixtures);

      const smokeOk = Boolean(
        coreControlBaseline?.ready &&
        fixtures.sampleAgentCount === 16 &&
        fixtures.tokenCount >= 12 &&
        fixtures.combatantCount >= 12 &&
        resetDiffs.length === 0
      );
      addCheck(report, {
        gate: "harness",
        id: "harness-smoke",
        title: "Harness startup, core-only control world, fixture seeding, verification, and full reset proof",
        status: smokeOk ? "pass" : "fail",
        reason: smokeOk
          ? ""
          : resetDiffs.length
            ? `resetFixtureHealth left differences from seeded snapshot: ${resetDiffs.join("; ")}`
            : "Harness smoke preconditions were not met.",
        evidence: {
          coreControlReady: Boolean(coreControlBaseline?.ready),
          coreVersion: coreControlBaseline?.coreVersion ?? null,
          sampleAgentCount: fixtures.sampleAgentCount,
          tokenCount: fixtures.tokenCount,
          combatantCount: fixtures.combatantCount,
          resetDiffCount: resetDiffs.length,
          resetDiffs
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
