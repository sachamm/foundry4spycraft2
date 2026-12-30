/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * CLI argument parser for the Phase 4 live acceptance suite (`npm run accept:live`).
 */
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export const DEFAULT_ACCEPT_DATA_DIR = process.env.SPYCRAFT_ACCEPT_DATA_DIR || join(tmpdir(), "spycraft2-accept-834");
export const VALID_GATES = [1, 2, 3, 4];

function parseGateSpec(raw) {
  if (!raw || typeof raw !== "string") {
    throw new Error("Invalid --gate value. Expected one or more gate numbers 1..4 (e.g. --gate=1 or --gate=1,2).");
  }
  const gates = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (/^\d+\.\.\d+$/.test(trimmed)) {
      const [startStr, endStr] = trimmed.split("..");
      const start = Number(startStr);
      const end = Number(endStr);
      if (!VALID_GATES.includes(start) || !VALID_GATES.includes(end) || start > end) {
        throw new Error(`Invalid --gate range "${trimmed}". Expected 1..4.`);
      }
      for (let g = start; g <= end; g++) {
        if (!gates.includes(g)) gates.push(g);
      }
    } else if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (!VALID_GATES.includes(n)) {
        throw new Error(`Invalid --gate value "${trimmed}". Expected 1, 2, 3, or 4.`);
      }
      if (!gates.includes(n)) gates.push(n);
    } else {
      throw new Error(`Invalid --gate token "${trimmed}". Expected 1..4.`);
    }
  }
  if (!gates.length) {
    throw new Error("Invalid --gate value: no gates selected.");
  }
  return gates.sort((a, b) => a - b);
}

/** Parse and validate CLI arguments for `tools/live-acceptance/run.mjs`. */
export function parseAcceptArgs(argv = process.argv.slice(2), { cwd = process.cwd() } = {}) {
  const opts = {
    gates: [...VALID_GATES],
    explicitGates: false,
    only: [],
    outDir: null,
    dataDir: DEFAULT_ACCEPT_DATA_DIR,
    foundryApp: null,
    headed: false,
    help: false
  };

  for (const arg of argv) {
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--headed") {
      opts.headed = true;
    } else if (arg.startsWith("--gate=")) {
      opts.gates = parseGateSpec(arg.slice("--gate=".length));
      opts.explicitGates = true;
    } else if (arg.startsWith("--only=")) {
      const vals = arg
        .slice("--only=".length)
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
      if (!vals.length) throw new Error("--only requires a non-empty check name or substring.");
      opts.only.push(...vals);
    } else if (arg.startsWith("--out=")) {
      const raw = arg.slice("--out=".length).trim();
      if (!raw) throw new Error("--out requires a directory path.");
      opts.outDir = resolve(cwd, raw);
    } else if (arg.startsWith("--data-dir=")) {
      const raw = arg.slice("--data-dir=".length).trim();
      if (!raw) throw new Error("--data-dir requires a directory path.");
      opts.dataDir = resolve(cwd, raw);
    } else if (arg.startsWith("--foundry-app=")) {
      const raw = arg.slice("--foundry-app=".length).trim();
      if (!raw) throw new Error("--foundry-app requires a path.");
      opts.foundryApp = resolve(cwd, raw);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}

/** Whether `--only` selects the harness smoke mode (requires exact token `harness-smoke`). */
export function isHarnessSmokeMode(only = []) {
  return (
    Array.isArray(only) &&
    only.length > 0 &&
    only.every(token => String(token).trim().toLowerCase() === "harness-smoke")
  );
}

/**
 * Validate requested gates against `--only=harness-smoke` and the gates wired in this branch.
 * Throws a clear error if `--only=harness-smoke` is combined with any explicit `--gate`,
 * or if a requested gate is not in `availableGates`.
 */
export function validateAcceptMode(opts, availableGates = VALID_GATES) {
  const harnessSmoke = isHarnessSmokeMode(opts.only);
  if (harnessSmoke && opts.explicitGates) {
    throw new Error(
      `Cannot combine --only=harness-smoke with explicit --gate=${opts.gates.join(",")}; harness-smoke does not execute gates 1–4.`
    );
  }
  if (!harnessSmoke) {
    const missingGates = opts.gates.filter(g => !availableGates.includes(g));
    if (missingGates.length > 0) {
      const avail = availableGates.length ? availableGates.join(", ") : "none";
      throw new Error(
        `Requested gate(s) [${missingGates.join(", ")}] are not wired in this branch yet (available gates: ${avail}). Use --only=harness-smoke to verify harness startup, core-only control, and fixtures.`
      );
    }
  }
  return { harnessSmoke };
}

/** Return true if a check id matches the `--only` filter list (or if no filter is set). */
export function matchesOnlyFilter(checkId, onlyList = []) {
  if (!onlyList?.length) return true;
  const hay = String(checkId ?? "").toLowerCase();
  return onlyList.some(needle => hay.includes(String(needle).toLowerCase()));
}

export function formatUsage() {
  return [
    "Usage: npm run accept:live -- [options]",
    "",
    "Options:",
    "  --gate=1..4          Run specific gate(s): e.g. --gate=1, --gate=1,2, --gate=1..4",
    "  --only=<name>        Filter checks by id or substring (repeatable or comma-separated)",
    "  --out=<dir>          Report output directory (default: .accept-results/<timestamp>)",
    `  --data-dir=<dir>     Isolated Foundry data directory (default: ${DEFAULT_ACCEPT_DATA_DIR})`,
    "  --foundry-app=<dir>  Explicit Foundry VTT resources/app directory",
    "  --headed             Launch headed Chromium instead of headless",
    "  --help, -h           Show this help text"
  ].join("\n");
}
