/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Machine-readable JSON and Markdown report builder for the live acceptance suite.
 * Every check records `pass`, `fail`, or `not-tested` with structured evidence and
 * an explicit reason for any failure or `not-tested` status.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const REPORT_SCHEMA_VERSION = 1;
export const CHECK_STATUSES = Object.freeze(["pass", "fail", "not-tested"]);

const SENSITIVE_KEY_RE =
  /(license|licence|signature|secret|password|apikey|api_key|privatekey|private_key|authtoken|auth_token|accesstoken|access_token|tokensecret|token_secret|authorization|cookie)/i;

const HOME_FWD = homedir().replace(/\\/g, "/");
const HOME_BACK = homedir().replace(/\//g, "\\");

function redactHomePaths(str) {
  let out = String(str);
  if (HOME_FWD && out.includes(HOME_FWD)) out = out.split(HOME_FWD).join("~");
  if (HOME_BACK && out.includes(HOME_BACK)) out = out.split(HOME_BACK).join("~");
  return out;
}

/** Recursively redact sensitive keys and local home directory paths so credentials/usernames are never written to reports. */
export function sanitizeEvidence(value, depth = 0) {
  if (depth > 10) return "[max-depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return redactHomePaths(value);
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(item => sanitizeEvidence(item, depth + 1));
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = sanitizeEvidence(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

/** Create a new empty acceptance report envelope. */
export function createReport({ meta = {}, gatesRequested = [] } = {}) {
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    meta: sanitizeEvidence(meta),
    gatesRequested: [...gatesRequested],
    fixtures: null,
    pageErrors: [],
    consoleErrors: [],
    checks: []
  };
}

/** Record one check result with strict validation. */
export function addCheck(
  report,
  {
    gate,
    id,
    title,
    status,
    evidence = null,
    reason = "",
    screenshot = null,
    durationMs = 0,
    startedAt = null,
    finishedAt = null
  }
) {
  if (!CHECK_STATUSES.includes(status)) {
    throw new Error(`Invalid check status "${status}" for "${id}". Expected pass, fail, or not-tested.`);
  }
  if (!id || typeof id !== "string") {
    throw new Error("Check requires a non-empty string id.");
  }
  if (!title || typeof title !== "string") {
    throw new Error(`Check "${id}" requires a non-empty string title.`);
  }
  const cleanReason = String(reason ?? "").trim();
  if (status === "not-tested" && !cleanReason) {
    throw new Error(`Check "${id}" marked not-tested must include a non-empty reason.`);
  }
  if (status === "fail" && !cleanReason && !evidence) {
    throw new Error(`Check "${id}" marked fail must include a reason or evidence.`);
  }
  const dur = Number.isFinite(durationMs) ? Math.round(durationMs) : 0;
  const endMs = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const startMs = startedAt ? new Date(startedAt).getTime() : Math.max(0, endMs - dur);
  const normalizedGate = gate === "harness" ? "harness" : Number(gate);
  const entry = {
    gate: normalizedGate,
    id,
    title,
    status,
    reason: cleanReason || null,
    screenshot: screenshot ? String(screenshot).replace(/\\/g, "/") : null,
    startedAt: new Date(startMs).toISOString(),
    finishedAt: new Date(endMs).toISOString(),
    durationMs: dur,
    evidence: evidence === null || evidence === undefined ? null : sanitizeEvidence(evidence)
  };
  report.checks.push(entry);
  return entry;
}

/** Compute overall and per-gate summary counts. */
export function summarizeReport(report) {
  const counts = { pass: 0, fail: 0, "not-tested": 0, total: 0 };
  const byGate = {};
  for (const check of report.checks ?? []) {
    counts[check.status] = (counts[check.status] ?? 0) + 1;
    counts.total += 1;
    const gKey = String(check.gate);
    byGate[gKey] ??= { pass: 0, fail: 0, "not-tested": 0, total: 0 };
    byGate[gKey][check.status] += 1;
    byGate[gKey].total += 1;
  }
  const spycraftPageErrors = (report.pageErrors ?? []).filter(e => e.spycraftOriginated).length;
  const spycraftConsoleErrors = (report.consoleErrors ?? []).filter(e => e.spycraftOriginated).length;
  const isHarnessSmoke = report.meta?.mode === "harness-smoke";
  const isPartial = !isHarnessSmoke && (report.meta?.partial === true || (report.meta?.only ?? []).length > 0);
  const expectedIds =
    !isHarnessSmoke && !isPartial && Array.isArray(report.meta?.expectedCheckIds) ? report.meta.expectedCheckIds : [];
  const recordedIds = new Set((report.checks ?? []).map(c => c.id));
  const missingCheckIds = expectedIds.filter(id => !recordedIds.has(id));
  const incomplete = !isHarnessSmoke && !isPartial && (counts["not-tested"] > 0 || missingCheckIds.length > 0);
  const ok =
    counts.total > 0 &&
    counts.pass > 0 &&
    counts.fail === 0 &&
    !incomplete &&
    spycraftPageErrors === 0 &&
    spycraftConsoleErrors === 0;
  return { ok, incomplete, missingCheckIds, counts, byGate, spycraftPageErrors, spycraftConsoleErrors };
}

function escapeMdCell(text) {
  return String(text ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function formatEvidenceSnippet(evidence) {
  if (!evidence) return "";
  if (typeof evidence === "string") return evidence;
  try {
    const json = JSON.stringify(evidence);
    return json.length > 180 ? `${json.slice(0, 177)}...` : json;
  } catch {
    return String(evidence);
  }
}

/** Render a human-readable Markdown report from the structured acceptance report. */
export function formatMarkdownReport(report) {
  const summary = summarizeReport(report);
  const isHarnessSmoke = report.meta?.mode === "harness-smoke";
  const isPartial = !isHarnessSmoke && (report.meta?.partial === true || (report.meta?.only ?? []).length > 0);
  const lines = [];
  if (isHarnessSmoke) {
    lines.push("# Live Foundry v14 Acceptance Report (Harness Smoke Run — Not Gate Evidence)");
  } else if (isPartial) {
    lines.push("# Live Foundry v14 Acceptance Report (Partial Filtered Run)");
  } else {
    lines.push("# Live Foundry v14 Acceptance Report");
  }
  lines.push("");
  const baseVerdict = summary.ok
    ? "PASS"
    : summary.incomplete &&
        summary.counts.fail === 0 &&
        summary.spycraftPageErrors === 0 &&
        summary.spycraftConsoleErrors === 0
      ? "INCOMPLETE"
      : "FAIL";
  const overallLabel = isHarnessSmoke
    ? `${baseVerdict} (harness smoke only — no gates 1–4 executed)`
    : isPartial
      ? `${baseVerdict} (PARTIAL — filtered by --only)`
      : baseVerdict;
  lines.push(`- **Overall:** ${overallLabel}`);
  lines.push(`- **Started:** ${report.startedAt}`);
  if (report.finishedAt) lines.push(`- **Finished:** ${report.finishedAt}`);
  if (report.meta?.gitSha) {
    const dirtyLabel = report.meta.gitDirty === true ? " (DIRTY working tree)" : " (clean working tree)";
    lines.push(`- **Git SHA:** \`${report.meta.gitSha}\`${dirtyLabel}`);
  }
  if (report.meta?.builtCommit) {
    const servedDirty = report.meta.gitDirty === true ? " [DIRTY]" : "";
    lines.push(`- **Served build:** \`${report.meta.builtCommit}\`${servedDirty}`);
  }
  if (report.meta?.foundryVersion) lines.push(`- **Foundry:** ${report.meta.foundryVersion}`);
  if (report.meta?.systemVersion) lines.push(`- **System:** ${report.meta.systemVersion}`);
  const gatesRequestedLabel = isHarnessSmoke
    ? "none (harness smoke only)"
    : (report.gatesRequested ?? []).length > 0
      ? report.gatesRequested.join(", ")
      : "none";
  lines.push(`- **Gates requested:** ${gatesRequestedLabel}`);
  if ((report.meta?.only ?? []).length > 0) {
    lines.push(`- **Filter (--only):** ${report.meta.only.join(", ")}`);
  }
  lines.push(
    `- **Checks:** ${summary.counts.pass} pass, ${summary.counts.fail} fail, ${summary.counts["not-tested"]} not-tested (${summary.counts.total} total)`
  );
  if (summary.missingCheckIds.length > 0) {
    lines.push(`- **Missing expected checks:** ${summary.missingCheckIds.join(", ")}`);
  }
  lines.push(
    `- **Page errors:** ${(report.pageErrors ?? []).length} total (${summary.spycraftPageErrors} Spycraft-originated)`
  );
  lines.push(
    `- **Console errors:** ${(report.consoleErrors ?? []).length} total (${summary.spycraftConsoleErrors} Spycraft-originated)`
  );
  lines.push("");

  if (report.fixtures) {
    lines.push("## Fixtures");
    lines.push("");
    lines.push("```json");
    lines.push(JSON.stringify(report.fixtures, null, 2));
    lines.push("```");
    lines.push("");
  }

  const sortGateKey = (a, b) => {
    if (String(a) === "harness") return -1;
    if (String(b) === "harness") return 1;
    return Number(a) - Number(b);
  };
  const labelGateKey = key => (String(key) === "harness" ? "Harness" : `Gate ${key}`);

  lines.push("## Gate Summary");
  lines.push("");
  lines.push("| Gate | Pass | Fail | Not tested | Total |");
  lines.push("| --- | ---: | ---: | ---: | ---: |");
  for (const gKey of Object.keys(summary.byGate).sort(sortGateKey)) {
    const g = summary.byGate[gKey];
    lines.push(`| ${labelGateKey(gKey)} | ${g.pass} | ${g.fail} | ${g["not-tested"]} | ${g.total} |`);
  }
  lines.push("");

  const gatesPresent = [...new Set((report.checks ?? []).map(c => c.gate))].sort(sortGateKey);
  for (const gate of gatesPresent) {
    lines.push(`## ${labelGateKey(gate)}`);
    lines.push("");
    lines.push("| Check | Status | Duration | Evidence / Reason | Screenshot |");
    lines.push("| --- | --- | ---: | --- | --- |");
    for (const check of report.checks.filter(c => c.gate === gate)) {
      const detail = check.reason
        ? `${check.reason}${check.evidence ? ` (${formatEvidenceSnippet(check.evidence)})` : ""}`
        : formatEvidenceSnippet(check.evidence);
      const shot = check.screenshot ? `\`${check.screenshot}\`` : "—";
      lines.push(
        `| \`${escapeMdCell(check.id)}\` — ${escapeMdCell(check.title)} | **${check.status}** | ${check.durationMs}ms | ${escapeMdCell(detail) || "—"} | ${shot} |`
      );
    }
    lines.push("");
  }

  const failures = (report.checks ?? []).filter(c => c.status === "fail");
  if (failures.length) {
    lines.push("## Failures");
    lines.push("");
    for (const f of failures) {
      lines.push(`### \`${f.id}\` — ${f.title}`);
      if (f.reason) lines.push(`- **Reason:** ${f.reason}`);
      if (f.screenshot) lines.push(`- **Screenshot:** \`${f.screenshot}\``);
      if (f.evidence) {
        lines.push("```json");
        lines.push(JSON.stringify(f.evidence, null, 2));
        lines.push("```");
      }
      lines.push("");
    }
  }

  const notTested = (report.checks ?? []).filter(c => c.status === "not-tested");
  if (notTested.length) {
    lines.push("## Not Tested");
    lines.push("");
    for (const nt of notTested) {
      lines.push(`- \`${nt.id}\` (${nt.title}): ${nt.reason}`);
    }
    lines.push("");
  }

  if ((report.pageErrors ?? []).length) {
    lines.push("## Page Errors");
    lines.push("");
    for (const err of report.pageErrors) {
      lines.push(
        `- [${err.client ?? "unknown"}] (${err.spycraftOriginated ? "spycraft" : "core/other"}): ${escapeMdCell(err.message)}`
      );
      if (err.stack) {
        lines.push("```text");
        lines.push(String(err.stack));
        lines.push("```");
      }
    }
    lines.push("");
  }

  const consoleTypeErrors = (report.consoleErrors ?? []).filter(e => e.isTypeError || e.spycraftOriginated);
  if (consoleTypeErrors.length) {
    lines.push("## Console TypeErrors / Spycraft Console Errors");
    lines.push("");
    for (const err of consoleTypeErrors) {
      lines.push(
        `- [${err.client ?? "unknown"}] (${err.spycraftOriginated ? "spycraft" : "core/other"}${err.isTypeError ? ", TypeError" : ""}): ${escapeMdCell(err.text)}${err.location ? ` (${escapeMdCell(err.location)})` : ""}`
      );
    }
    lines.push("");
  }

  return `${lines.join("\n")}\n`;
}

/** Finalize and write `report.json` and `report.md` into `outDir`. */
export function writeReportFiles(outDir, report) {
  mkdirSync(outDir, { recursive: true });
  report.finishedAt = report.finishedAt ?? new Date().toISOString();
  const payload = sanitizeEvidence({
    ...report,
    summary: summarizeReport(report)
  });
  const jsonPath = join(outDir, "report.json");
  const mdPath = join(outDir, "report.md");
  writeFileSync(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  writeFileSync(mdPath, formatMarkdownReport(payload), "utf8");
  return { jsonPath, mdPath, summary: payload.summary };
}
