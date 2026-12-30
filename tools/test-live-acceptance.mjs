/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Unit tests for pure helpers in tools/live-acceptance/lib/ (runs in CI without Foundry).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { startFoundryServer } from "./bench-browser/foundry-harness.mjs";
import { createOnceCleanup, createShutdownCoordinator } from "./live-acceptance/lib/cleanup.mjs";

import {
  DEFAULT_ACCEPT_DATA_DIR,
  isHarnessSmokeMode,
  matchesOnlyFilter,
  parseAcceptArgs,
  validateAcceptMode
} from "./live-acceptance/lib/cli.mjs";
import { createInteractionCounter, evaluateInteractionBudget } from "./live-acceptance/lib/counters.mjs";
import {
  diffCapturedPayloads,
  isSpycraftOriginatedError,
  scanForForbiddenSecrets,
  validateHiddenTokenBlastFrames
} from "./live-acceptance/lib/payload-diff.mjs";
import {
  addCheck,
  createReport,
  formatMarkdownReport,
  sanitizeEvidence,
  summarizeReport,
  writeReportFiles
} from "./live-acceptance/lib/report.mjs";

test("CLI parser handles gates, ranges, --only filters, and rejects invalid inputs", () => {
  const defaults = parseAcceptArgs([]);
  assert.deepEqual(defaults.gates, [1, 2, 3, 4]);
  assert.equal(defaults.dataDir, DEFAULT_ACCEPT_DATA_DIR);
  assert.deepEqual(defaults.only, []);

  const range = parseAcceptArgs(["--gate=1..3", "--only=agent-play,npc"]);
  assert.deepEqual(range.gates, [1, 2, 3]);
  assert.deepEqual(range.only, ["agent-play", "npc"]);

  const list = parseAcceptArgs(["--gate=4,1", "--headed"]);
  assert.deepEqual(list.gates, [1, 4]);
  assert.equal(list.headed, true);

  assert.throws(() => parseAcceptArgs(["--gate=5"]), /Invalid --gate/);
  assert.throws(() => parseAcceptArgs(["--gate=3..1"]), /Invalid --gate/);
  assert.throws(() => parseAcceptArgs(["--unknown"]), /Unknown CLI argument/);

  assert.equal(matchesOnlyFilter("g1-agent-play-light-1280x720", ["agent-play"]), true);
  assert.equal(matchesOnlyFilter("g1-npc-play-special", ["agent-play"]), false);
  assert.equal(matchesOnlyFilter("anything", []), true);
});

test("Report builder enforces strict status validation, sanitizes secrets, and writes JSON + Markdown", () => {
  const report = createReport({
    meta: { gitSha: "abc1234", licenseKey: "SHOULD-BE-REDACTED" },
    gatesRequested: [1]
  });
  assert.equal(report.meta.licenseKey, "[REDACTED]");

  assert.throws(
    () => addCheck(report, { gate: 1, id: "bad", title: "Bad", status: "not-tested" }),
    /must include a non-empty reason/
  );
  assert.throws(
    () => addCheck(report, { gate: 1, id: "bad2", title: "Bad 2", status: "fail" }),
    /must include a reason or evidence/
  );
  assert.throws(
    () => addCheck(report, { gate: 1, id: "bad3", title: "Bad 3", status: "skipped" }),
    /Invalid check status/
  );

  addCheck(report, {
    gate: 1,
    id: "g1-agent-play",
    title: "Agent Play budget",
    status: "pass",
    evidence: { height: 470, tokenSecret: "hidden" },
    screenshot: "screenshots/agent.png",
    durationMs: 120
  });
  addCheck(report, {
    gate: 1,
    id: "g1-core-control",
    title: "Core-only control",
    status: "not-tested",
    reason: "No core-only system staged"
  });

  const summary = summarizeReport(report);
  // A full unfiltered run with any not-tested check is INCOMPLETE (ok: false), never PASS.
  assert.equal(summary.ok, false);
  assert.equal(summary.incomplete, true);
  assert.deepEqual(summary.counts, { pass: 1, fail: 0, "not-tested": 1, total: 2 });
  assert.equal(report.checks[0].evidence.tokenSecret, "[REDACTED]");
  assert.match(formatMarkdownReport(report), /\*\*Overall:\*\* INCOMPLETE/);

  // A Spycraft-originated pageerror or console error fails the overall report even if checks passed
  report.pageErrors.push({
    client: "GC1",
    message: "boom",
    stack: "Error: boom\n  at systems/spycraft2/module/x.mjs:10:2",
    spycraftOriginated: true
  });
  report.consoleErrors.push({
    client: "Player1",
    text: "TypeError: Cannot set y",
    location: "http://127.0.0.1:30000/systems/spycraft2/module/y.mjs:5:1",
    isTypeError: true,
    spycraftOriginated: true
  });
  const afterErrSummary = summarizeReport(report);
  assert.equal(afterErrSummary.ok, false);
  assert.equal(afterErrSummary.spycraftConsoleErrors, 1);

  const md = formatMarkdownReport(report);
  assert.match(md, /# Live Foundry v14 Acceptance Report/);
  assert.match(md, /\*\*Overall:\*\* FAIL/);
  assert.match(md, /at systems\/spycraft2\/module\/x\.mjs:10:2/);
  assert.match(md, /## Console TypeErrors \/ Spycraft Console Errors/);
  assert.match(md, /g1-agent-play/);
  assert.match(md, /No core-only system staged/);

  const tmp = mkdtempSync(join(tmpdir(), "sc2-accept-test-"));
  try {
    const { jsonPath, mdPath } = writeReportFiles(tmp, report);
    const savedJson = JSON.parse(readFileSync(jsonPath, "utf8"));
    const savedMd = readFileSync(mdPath, "utf8");
    assert.equal(savedJson.schemaVersion, 1);
    assert.equal(savedJson.summary.ok, false);
    assert.ok(savedMd.includes("g1-core-control"));
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  assert.deepEqual(
    sanitizeEvidence({ ok: 1, tokenUuid: "Scene.1.Token.2", license: "xyz", nested: { password: "pw" } }),
    {
      ok: 1,
      tokenUuid: "Scene.1.Token.2",
      license: "[REDACTED]",
      nested: { password: "[REDACTED]" }
    }
  );
});

test("Interaction counters separate activations from transitions/scrolling and fail on mandatory scroll", () => {
  const counter = createInteractionCounter("Player1");
  counter.recordClick("Select target");
  counter.recordKeyAction("Shift+Click weapon");
  counter.recordDialogTransition("Attack dialog open");
  counter.recordFocusChange("Submit button");

  const snap = counter.snapshot();
  assert.equal(snap.activations, 2);
  assert.equal(snap.clicks, 1);
  assert.equal(snap.keyActions, 1);
  assert.equal(snap.dialogTransitions, 1);
  assert.equal(snap.focusChanges, 1);
  assert.equal(snap.scrollEvents, 0);

  const passEval = evaluateInteractionBudget(snap, { maxActivations: 2, requireNoMandatoryScroll: true });
  assert.equal(passEval.pass, true);

  counter.recordScroll("Scrolled sheet to reach weapon");
  const scrollEval = evaluateInteractionBudget(counter.snapshot(), {
    maxActivations: 3,
    requireNoMandatoryScroll: true
  });
  assert.equal(scrollEval.pass, false);
  assert.match(scrollEval.violations[0], /mandatory scrolling/);

  counter.recordClick("Extra click");
  counter.recordClick("Another click");
  const overBudget = evaluateInteractionBudget(counter.snapshot(), {
    maxActivations: 3,
    requireNoMandatoryScroll: false
  });
  assert.equal(overBudget.pass, false);
  assert.match(overBudget.violations[0], /exceeded budget/);
});

test("Payload diffing and secret scanning detect unauthorized wire disclosures", () => {
  const baseline = {
    actors: [{ id: "npc1", name: "Dock Guard" }],
    settings: { conflicts: {} }
  };
  const observed = {
    actors: [{ id: "npc1", name: "Dock Guard" }],
    settings: {
      conflicts: {
        c1: { name: "Chase", preyStrategy: "Ambush!", privateDc: 22 }
      }
    }
  };

  const diff = diffCapturedPayloads(baseline, observed);
  assert.equal(diff.added.length, 3);
  assert.equal(diff.changed.length, 0);

  const findings = scanForForbiddenSecrets(observed, [
    { label: "Unrevealed opponent Strategy", value: "Ambush!" },
    { label: "Private DC", keyPattern: /privateDc/gi }
  ]);
  assert.equal(findings.length, 2);
  assert.equal(findings[0].label, "Unrevealed opponent Strategy");
  assert.equal(findings[1].label, "Private DC");

  // Allowlisted path (e.g. submitting player's own choice) is permitted
  const permitted = scanForForbiddenSecrets({ ownChoice: "Ambush!" }, [
    { label: "Unrevealed opponent Strategy", value: "Ambush!", allowPaths: ["ownChoice"] }
  ]);
  assert.equal(permitted.length, 0);

  // Digit-boundary valuePattern avoids false positives on 13-digit timestamps while catching real DC leaks
  const dcSecret = [{ label: "BarePrivateDC4739", valuePattern: /(?<!\d)4739(?!\d)/ }];
  const timestampOnly = scanForForbiddenSecrets(
    { _stats: { createdTime: 1798574739123, modifiedTime: "1798574739999" }, raw: '42["ok",{"ts":1798574739123}]' },
    dcSecret
  );
  assert.equal(timestampOnly.length, 0);

  const jsonNumberHit = scanForForbiddenSecrets({ dc: 4739 }, dcSecret);
  assert.equal(jsonNumberHit.length, 1);

  const quotedStringHit = scanForForbiddenSecrets({ raw: '42["modifyDocument",{"dc":"4739"}]' }, dcSecret);
  assert.equal(quotedStringHit.length, 1);

  const cardTextHit = scanForForbiddenSecrets({ content: "<p>Check failed against DC 4739.</p>" }, dcSecret);
  assert.equal(cardTextHit.length, 1);

  const pathOnlyNoHit = scanForForbiddenSecrets({ key_4739: "safe value" }, dcSecret);
  assert.equal(pathOnlyNoHit.length, 0);

  assert.equal(
    isSpycraftOriginatedError({ stack: "at foo (http://127.0.0.1:30000/systems/spycraft2/module/x.mjs:10)" }),
    true
  );
  assert.equal(isSpycraftOriginatedError({ stack: "at bar (http://127.0.0.1:30000/scripts/foundry.mjs:10)" }), false);
});

test("Hidden Blast frame validator allows clean lock+state-update pairs and catches Blast fields or orphan locks", () => {
  const tokId = "TokHidden123";
  const parentDelta = `Scene.S1.Token.${tokId}.ActorDelta.${tokId}`;
  const makeFrame = (seq, body) => ({
    seq,
    key: `modifyDocument:${body.type}`,
    payload: ["modifyDocument", body],
    raw: `42${JSON.stringify(["modifyDocument", body])}`
  });

  const cleanLockCreate = makeFrame(1, {
    type: "Item",
    action: "create",
    operation: { parentUuid: parentDelta },
    result: [
      {
        _id: "sc2ResourceLock1",
        name: "Spycraft resource transaction",
        type: "gear",
        flags: { spycraft2: { resourceLock: { token: "abc", userId: "gc1", started: 123 } } }
      }
    ]
  });
  const stateUpdate = makeFrame(2, {
    type: "Token",
    action: "update",
    operation: { parentUuid: "Scene.S1" },
    result: [{ _id: tokId, y: 800 }]
  });
  const cleanLockDelete = makeFrame(3, {
    type: "Item",
    action: "delete",
    operation: { parentUuid: parentDelta },
    result: ["sc2ResourceLock1"]
  });

  // Valid case: lock create -> real state update -> lock delete
  const valid = validateHiddenTokenBlastFrames([cleanLockCreate, stateUpdate, cleanLockDelete], {
    hiddenTokId: tokId,
    forbiddenBlastTerms: ["Fragmentation Grenade", "msgBlast99"]
  });
  assert.equal(valid.pass, true);
  assert.equal(valid.lockPairCount, 1);
  assert.equal(valid.stateUpdateCount, 1);

  // Negative control 1: lock item with an added Blast field MUST fail!
  const taintedLockCreate = makeFrame(1, {
    type: "Item",
    action: "create",
    operation: { parentUuid: parentDelta },
    result: [
      {
        _id: "sc2ResourceLock1",
        name: "Spycraft resource transaction",
        type: "gear",
        flags: {
          spycraft2: {
            resourceLock: { token: "abc", userId: "gc1", started: 123, blastMsg: "msgBlast99" }
          }
        }
      }
    ]
  });
  const tainted = validateHiddenTokenBlastFrames([taintedLockCreate, stateUpdate, cleanLockDelete], {
    hiddenTokId: tokId,
    forbiddenBlastTerms: ["Fragmentation Grenade", "msgBlast99"]
  });
  assert.equal(tainted.pass, false);
  assert.ok(tainted.violations.some(v => v.kind === "invalid-lock-item"));

  // Negative control 2: orphan lock create/delete with NO intervening state update MUST fail!
  const orphan = validateHiddenTokenBlastFrames([cleanLockCreate, cleanLockDelete], {
    hiddenTokId: tokId,
    forbiddenBlastTerms: ["Fragmentation Grenade"]
  });
  assert.equal(orphan.pass, false);
  assert.equal(orphan.lockPairCount, 0);
  assert.ok(orphan.violations.some(v => v.kind === "lock-without-state-update"));

  // Negative control 3: forbidden term in outer lock-create operation metadata MUST fail!
  const taintedLockCreateOp = makeFrame(1, {
    type: "Item",
    action: "create",
    operation: { parentUuid: parentDelta, privateBlastMessage: "msgBlast99" },
    result: [
      {
        _id: "sc2ResourceLock1",
        name: "Spycraft resource transaction",
        type: "gear",
        flags: { spycraft2: { resourceLock: { token: "abc", userId: "gc1", started: 123 } } }
      }
    ]
  });
  const taintedOpCreate = validateHiddenTokenBlastFrames([taintedLockCreateOp, stateUpdate, cleanLockDelete], {
    hiddenTokId: tokId,
    forbiddenBlastTerms: ["Fragmentation Grenade", "msgBlast99"]
  });
  assert.equal(taintedOpCreate.pass, false);
  assert.ok(taintedOpCreate.violations.some(v => v.kind === "forbidden-blast-term-in-lock-create"));

  // Negative control 4: forbidden term in lock-delete frame MUST fail!
  const taintedLockDeleteOp = makeFrame(3, {
    type: "Item",
    action: "delete",
    operation: { parentUuid: parentDelta, privateBlastMessage: "msgBlast99" },
    result: ["sc2ResourceLock1"]
  });
  const taintedOpDelete = validateHiddenTokenBlastFrames([cleanLockCreate, stateUpdate, taintedLockDeleteOp], {
    hiddenTokId: tokId,
    forbiddenBlastTerms: ["Fragmentation Grenade", "msgBlast99"]
  });
  assert.equal(taintedOpDelete.pass, false);
  assert.ok(taintedOpDelete.violations.some(v => v.kind === "forbidden-blast-term-in-lock-delete"));

  // Stopped by cover: requireZeroFrames fails if ANY frame mentions hidden token
  const stoppedFail = validateHiddenTokenBlastFrames([stateUpdate], {
    hiddenTokId: tokId,
    requireZeroFrames: true
  });
  assert.equal(stoppedFail.pass, false);
});

test("Hardened guards: zero-check report fails, zero-activation budget fails, and object-key secrets are caught", () => {
  const emptyReport = createReport({ meta: {}, gatesRequested: [1] });
  assert.equal(summarizeReport(emptyReport).ok, false);

  const zeroCounter = createInteractionCounter("NoOp");
  const zeroEval = evaluateInteractionBudget(zeroCounter.snapshot(), { maxActivations: 2 });
  assert.equal(zeroEval.pass, false);
  assert.ok(zeroEval.violations.some(v => /below required minimum/i.test(v)));

  const keyLeak = scanForForbiddenSecrets({ flags: { spycraft2: { targets: { HiddenTok999: true } } } }, [
    { label: "HiddenTok", value: "HiddenTok999" }
  ]);
  assert.equal(keyLeak.length, 1);
  assert.equal(keyLeak[0].kind, "key-path");

  // Calling evaluateInteractionBudget with no options object returns a violation instead of throwing
  const noOptsEval = evaluateInteractionBudget(zeroCounter.snapshot());
  assert.equal(noOptsEval.pass, false);
});

test("Harness smoke and partial --only reports never masquerade as full gate 1-4 passes", () => {
  const smokeReport = createReport({
    meta: { mode: "harness-smoke", only: ["harness-smoke"], gitSha: "abc1234", gitDirty: false },
    gatesRequested: []
  });
  addCheck(smokeReport, {
    gate: "harness",
    id: "harness-smoke",
    title: "Harness startup, core-only control world, fixture seeding, and verification",
    status: "pass"
  });
  const smokeSummary = summarizeReport(smokeReport);
  assert.equal(smokeSummary.ok, true);
  assert.deepEqual(Object.keys(smokeSummary.byGate), ["harness"]);
  for (const g of ["1", "2", "3", "4"]) {
    assert.equal(smokeSummary.byGate[g], undefined);
  }
  const smokeMd = formatMarkdownReport(smokeReport);
  assert.match(smokeMd, /Harness Smoke Run/i);
  assert.match(smokeMd, /Gates requested:\*\* none \(harness smoke only\)/);
  assert.doesNotMatch(smokeMd, /\| Gate [1-4] \|/);

  const partialReport = createReport({
    meta: { mode: "gates", partial: true, only: ["g1-chat-card-300px"], gitSha: "abc1234", gitDirty: false },
    gatesRequested: [1]
  });
  addCheck(partialReport, {
    gate: 1,
    id: "g1-chat-card-300px",
    title: "Chat card height",
    status: "pass"
  });
  const partialMd = formatMarkdownReport(partialReport);
  assert.match(partialMd, /Partial Filtered Run/i);
  assert.match(partialMd, /PARTIAL — filtered by --only/);

  // Missing expected check IDs on an unfiltered full run also mark the report INCOMPLETE (ok: false).
  const missingReport = createReport({
    meta: { expectedCheckIds: ["g1-a", "g1-b"] },
    gatesRequested: [1]
  });
  addCheck(missingReport, { gate: 1, id: "g1-a", title: "Check A", status: "pass" });
  const missingSummary = summarizeReport(missingReport);
  assert.equal(missingSummary.ok, false);
  assert.equal(missingSummary.incomplete, true);
  assert.deepEqual(missingSummary.missingCheckIds, ["g1-b"]);
  assert.match(formatMarkdownReport(missingReport), /\*\*Overall:\*\* INCOMPLETE/);
  assert.match(formatMarkdownReport(missingReport), /Missing expected checks:\*\* g1-b/);

  const explicit = parseAcceptArgs(["--gate=2", "--only=harness-smoke"]);
  assert.equal(explicit.explicitGates, true);
  const implicit = parseAcceptArgs(["--only=harness-smoke"]);
  assert.equal(implicit.explicitGates, false);

  // Smoke mode requires exact token `harness-smoke`; substrings like `s` or `smoke` must NOT trigger it.
  assert.equal(isHarnessSmokeMode(["harness-smoke"]), true);
  assert.equal(isHarnessSmokeMode(["s"]), false);
  assert.equal(isHarnessSmokeMode(["smoke"]), false);
  assert.equal(isHarnessSmokeMode(["harness-smoke", "g1-chat"]), false);
  assert.equal(isHarnessSmokeMode([]), false);
});

test("startFoundryServer registers stop handle via onSpawn before startup completes and stops child if onSpawn throws", async () => {
  const tmpApp = mkdtempSync(join(tmpdir(), "sc2-fake-foundry-app-"));
  const tmpData = mkdtempSync(join(tmpdir(), "sc2-fake-foundry-data-"));
  let spawned = null;
  let thrownProc = null;
  try {
    // Minimal dummy server script that stays alive until signalled without emitting Foundry ready output.
    writeFileSync(join(tmpApp, "main.mjs"), "setInterval(() => {}, 1000);\n", "utf8");
    const startupPromise = startFoundryServer({
      foundryAppPath: tmpApp,
      dataDir: tmpData,
      worldId: "test-world",
      startupTimeoutMs: 15000,
      onSpawn: handle => {
        spawned = handle;
      }
    });

    for (let i = 0; i < 40 && !spawned; i++) {
      await new Promise(r => setTimeout(r, 25));
    }
    assert.ok(spawned && typeof spawned.stop === "function", "Expected onSpawn to provide stop handle immediately");
    assert.equal(spawned.proc.exitCode, null, "Expected child process to still be running before stop()");

    await spawned.stop();
    await assert.rejects(startupPromise, /exited early|did not start/i);
    assert.ok(
      spawned.proc.exitCode !== null || spawned.proc.signalCode !== null,
      "Expected child process to exit after stop()"
    );
    spawned = null;

    // If onSpawn throws, startFoundryServer must stop the spawned child before rethrowing.
    await assert.rejects(
      startFoundryServer({
        foundryAppPath: tmpApp,
        dataDir: tmpData,
        worldId: "test-world",
        startupTimeoutMs: 15000,
        onSpawn: ({ proc }) => {
          thrownProc = proc;
          throw new Error("onSpawn boom");
        }
      }),
      /onSpawn boom/
    );
    assert.ok(
      thrownProc && (thrownProc.exitCode !== null || thrownProc.signalCode !== null),
      "Expected child process to be stopped when onSpawn throws"
    );
  } finally {
    if (spawned?.stop) await spawned.stop().catch(() => {});
    rmSync(tmpApp, { recursive: true, force: true });
    rmSync(tmpData, { recursive: true, force: true });
  }
});

test("createOnceCleanup and createShutdownCoordinator wait for full cleanup on concurrent calls and signals", async () => {
  // 1. Second cleanup call waits for the first in-flight promise and does not invoke fn twice.
  let runs = 0;
  let releaseFirst;
  const gate = new Promise(r => {
    releaseFirst = r;
  });
  let firstDone = false;
  const once = createOnceCleanup(async () => {
    runs += 1;
    await gate;
    firstDone = true;
  });
  const p1 = once();
  const p2 = once();
  assert.equal(p1, p2);
  let p2ResolvedEarly = false;
  p2.then(() => {
    if (!firstDone) p2ResolvedEarly = true;
  });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(p2ResolvedEarly, false);
  releaseFirst();
  await Promise.all([p1, p2]);
  assert.equal(runs, 1);
  assert.equal(p2ResolvedEarly, false);

  // 2. Signal during startup waits for active startup cleanup before exiting.
  let startupFinished = false;
  let exitAfterStartup = false;
  const cStartup = createShutdownCoordinator({
    onShutdown: async getActive => {
      const fn = getActive();
      if (fn) await fn();
    }
  });
  cStartup.registerCleanup(async () => {
    await new Promise(r => setTimeout(r, 30));
    startupFinished = true;
  });
  await cStartup.handleSignal("SIGINT", {
    onExit: () => {
      exitAfterStartup = startupFinished;
    }
  });
  assert.equal(startupFinished, true);
  assert.equal(exitAfterStartup, true);

  // 3. Signal between phases aborts before next server start and awaits any late cleanup registration.
  let lateCleanupFinished = false;
  const cBetween = createShutdownCoordinator({
    onShutdown: async getActive => {
      const fn = getActive();
      if (fn) await fn();
    }
  });
  const sigPromise = cBetween.handleSignal("SIGTERM", {});
  assert.throws(() => cBetween.assertNotAborted("phase 2"), /Aborted by signal/);
  cBetween.registerCleanup(async () => {
    await new Promise(r => setTimeout(r, 25));
    lateCleanupFinished = true;
  });
  await sigPromise;
  assert.equal(lateCleanupFinished, true);

  // 4. Signal during normal shutdown waits for the already-in-flight shutdown promise before exiting.
  let shutdownFinished = false;
  let exitAfterShutdown = false;
  const cDuring = createShutdownCoordinator({
    onShutdown: async () => {
      await new Promise(r => setTimeout(r, 35));
      shutdownFinished = true;
    }
  });
  const normalShutdown = cDuring.shutdown();
  await new Promise(r => setTimeout(r, 5));
  await cDuring.handleSignal("SIGINT", {
    onExit: () => {
      exitAfterShutdown = shutdownFinished;
    }
  });
  await normalShutdown;
  assert.equal(shutdownFinished, true);
  assert.equal(exitAfterShutdown, true);
});

test("Gate 3 Part 1 report with deferred not-tested or missing IDs never passes and lists missing/not-tested IDs", () => {
  const expected = ["g3-stationary-pointer-invalidation", "g3-penetrating-multihit-cover", "g3-mob-reload-checkpoints"];

  // Case A: deferred checks recorded as not-tested -> INCOMPLETE (never PASS)
  const deferredReport = createReport({
    meta: { gitSha: "abc123", gitDirty: false, expectedCheckIds: expected },
    gatesRequested: [3]
  });
  addCheck(deferredReport, { gate: 3, id: "g3-stationary-pointer-invalidation", title: "Stationary", status: "pass" });
  addCheck(deferredReport, {
    gate: 3,
    id: "g3-penetrating-multihit-cover",
    title: "Penetrating",
    status: "not-tested",
    reason: "Deferred to Part 2"
  });
  addCheck(deferredReport, {
    gate: 3,
    id: "g3-mob-reload-checkpoints",
    title: "Mob",
    status: "not-tested",
    reason: "Deferred to Part 2"
  });
  const deferredSummary = summarizeReport(deferredReport);
  assert.equal(deferredSummary.ok, false);
  assert.equal(deferredSummary.incomplete, true);
  assert.equal(deferredSummary.counts["not-tested"], 2);
  const deferredMd = formatMarkdownReport(deferredReport);
  assert.match(deferredMd, /- \*\*Overall:\*\* INCOMPLETE/);
  assert.match(deferredMd, /g3-penetrating-multihit-cover/);
  assert.match(deferredMd, /g3-mob-reload-checkpoints/);

  // Case B: expected IDs omitted entirely -> INCOMPLETE and missingExpectedCheckIds lists every missing ID
  const missingReport = createReport({
    meta: { gitSha: "abc123", gitDirty: false, expectedCheckIds: expected },
    gatesRequested: [3]
  });
  addCheck(missingReport, { gate: 3, id: "g3-stationary-pointer-invalidation", title: "Stationary", status: "pass" });
  const missingSummary = summarizeReport(missingReport);
  assert.equal(missingSummary.ok, false);
  assert.equal(missingSummary.incomplete, true);
  assert.deepEqual(missingSummary.missingCheckIds, ["g3-penetrating-multihit-cover", "g3-mob-reload-checkpoints"]);
  const missingMd = formatMarkdownReport(missingReport);
  assert.match(missingMd, /- \*\*Overall:\*\* INCOMPLETE/);
  assert.match(missingMd, /g3-penetrating-multihit-cover/);
  assert.match(missingMd, /g3-mob-reload-checkpoints/);
});

test("validateAcceptMode allows plain --only=harness-smoke (default gates) and rejects explicit --gate with harness-smoke", () => {
  // Plain --only=harness-smoke has default opts.gates = [1,2,3,4] and explicitGates = false -> must be allowed!
  const plainSmoke = parseAcceptArgs(["--only=harness-smoke"]);
  assert.equal(plainSmoke.explicitGates, false);
  assert.deepEqual(plainSmoke.gates, [1, 2, 3, 4]);
  assert.deepEqual(validateAcceptMode(plainSmoke, [1, 2, 3, 4]), { harnessSmoke: true });

  // Combining --only=harness-smoke with explicit --gate=3 (or any --gate) must throw clearly.
  const smokeWithGate3 = parseAcceptArgs(["--only=harness-smoke", "--gate=3"]);
  assert.throws(() => validateAcceptMode(smokeWithGate3, [1, 2, 3, 4]), /Cannot combine --only=harness-smoke/i);

  const smokeWithGate1 = parseAcceptArgs(["--only=harness-smoke", "--gate=1"]);
  assert.throws(() => validateAcceptMode(smokeWithGate1, [1, 2, 3, 4]), /Cannot combine --only=harness-smoke/i);

  // Requesting an unavailable gate without harness-smoke throws clearly.
  const missingGate4 = parseAcceptArgs(["--gate=4"]);
  assert.throws(() => validateAcceptMode(missingGate4, [1, 2, 3]), /not wired in this branch yet/i);
});
