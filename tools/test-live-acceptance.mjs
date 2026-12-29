/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Unit tests for pure helpers in tools/live-acceptance/lib/ (runs in CI without Foundry).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { DEFAULT_ACCEPT_DATA_DIR, matchesOnlyFilter, parseAcceptArgs } from "./live-acceptance/lib/cli.mjs";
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
  assert.equal(summary.ok, true);
  assert.deepEqual(summary.counts, { pass: 1, fail: 0, "not-tested": 1, total: 2 });
  assert.equal(report.checks[0].evidence.tokenSecret, "[REDACTED]");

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
});
