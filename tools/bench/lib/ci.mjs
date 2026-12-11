/**
 * Deterministic CI Node Gate evaluator and ci-budgets.json updater.
 * Enforces exact cascade min/max bounds, engine fixed-point passes, enrichHTML counts,
 * and KB/op ceilings (+10% headroom, auto-downgraded to advisory when nodeMajor/v8Major differs).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export function v8MajorMinor(v8Version = process.versions.v8) {
  const parts = String(v8Version ?? "").split(".");
  return parts.length >= 2 ? `${parts[0]}.${parts[1]}` : String(v8Version ?? "");
}

export function nodeMajorVersion(nodeVersion = process.versions.node) {
  return Number(String(nodeVersion ?? "0").split(".")[0]);
}

export const CI_CASE_IDS = new Set(
  (
    "engine/agent-l1 engine/agent-l10 engine/agent-l20-stress sheets/agent-prepare-context-l20 " +
    "sheets/npc-prepare-context-special cascades/combat-turn-advance cascades/document-mutations " +
    "cascades/transactions-lock-items cascades/transactions-lock-gm cascades/setting-gc-action-dice " +
    "cascades/setting-usage-periods cascades/setting-gc-state-reset"
  ).split(" ")
);

// Relative headroom plus a fixed minSlackKb floor (default 32 KB) for small-heap sampling variance.
export function buildCiBudgets(report, { headroomPct = 10, minSlackKb = 32, requiredCaseIds = null } = {}) {
  if (requiredCaseIds) {
    for (const id of requiredCaseIds) {
      const entry = report.cases?.[id];
      if (!entry) throw new Error(`Incomplete benchmark report: missing CI case '${id}'.`);
      if (!entry.checksum) throw new Error(`Incomplete benchmark report: missing checksum for '${id}'.`);
      if (!id.startsWith("cascades/") && entry.regime !== "cold" && !Number.isFinite(entry.alloc?.kbPerOp)) {
        throw new Error(`Incomplete benchmark report: missing alloc.kbPerOp for '${id}'.`);
      }
      if (id.startsWith("cascades/") && (!entry.bounds || !entry.counters)) {
        throw new Error(`Incomplete benchmark report: missing bounds/counters for '${id}'.`);
      }
    }
  }
  const factor = 1 + headroomPct / 100;
  const cases = {};

  for (const [id, entry] of Object.entries(report.cases ?? {})) {
    const budget = {};
    if (entry.checksum) budget.checksum = entry.checksum;

    if (Number.isFinite(entry.alloc?.kbPerOp)) {
      const kb = Number(entry.alloc.kbPerOp.toFixed(2));
      budget.kbPerOp = kb;
      budget.maxKbPerOp = Number((kb * factor + minSlackKb).toFixed(2));
    }

    if (entry.counters && typeof entry.counters === "object") {
      if (id.startsWith("cascades/") && entry.bounds) {
        budget.counters = structuredClone(entry.bounds);
      } else {
        budget.counters = {};
        for (const [k, v] of Object.entries(entry.counters)) {
          if (Number.isFinite(v)) {
            budget.counters[k] = { min: v, max: v };
          }
        }
      }
    }

    if (Object.keys(budget).length > 0) {
      cases[id] = budget;
    }
  }

  return {
    schemaVersion: 1,
    foundryMode: report.env?.foundryMode ?? "fake",
    nodeMajor: nodeMajorVersion(report.env?.node),
    v8Major: v8MajorMinor(report.env?.v8),
    headroomPct,
    updatedAt: new Date().toISOString(),
    cases
  };
}

export function loadCiBudgets(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`CI budgets file not found: ${filePath}. Run npm run bench:ci:update to create it.`);
  }
  return JSON.parse(readFileSync(filePath, "utf8"));
}

export function saveCiBudgets(filePath, budgets) {
  mkdirSync(dirname(filePath), { recursive: true });
  const meta = Object.entries(budgets)
    .filter(([k]) => k !== "cases")
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  const cases = Object.entries(budgets.cases ?? {}).map(
    ([id, cfg]) => `    ${JSON.stringify(id)}: ${JSON.stringify(cfg)}`
  );
  writeFileSync(filePath, `{\n${meta.join(",\n")},\n  "cases": {\n${cases.join(",\n")}\n  }\n}\n`, "utf8");
}

/**
 * Evaluate a Track A benchmark report against `tools/bench/ci-budgets.json`.
 * Returns `{ ok, failures, advisories, checksPassed }`.
 */
export function evaluateCiGate(report, budgets, currentEnv = report.env ?? {}) {
  const curNodeMajor = nodeMajorVersion(currentEnv.node ?? process.versions.node);
  const curV8Major = v8MajorMinor(currentEnv.v8 ?? process.versions.v8);
  const sameRuntime = curNodeMajor === budgets.nodeMajor && curV8Major === budgets.v8Major;

  const failures = [];
  const advisories = [];
  let checksPassed = 0;

  if (budgets.foundryMode && currentEnv.foundryMode && currentEnv.foundryMode !== budgets.foundryMode) {
    failures.push(`foundryMode mismatch: budget requires '${budgets.foundryMode}', got '${currentEnv.foundryMode}'.`);
  } else if (budgets.foundryMode) {
    checksPassed += 1;
  }

  if (!sameRuntime) {
    advisories.push(
      `Runtime mismatch (budget Node ${budgets.nodeMajor} / V8 ${budgets.v8Major}, current Node ${curNodeMajor} / V8 ${curV8Major}): KB/op ceiling breaches are downgraded to advisory warnings.`
    );
  }

  for (const [id, budget] of Object.entries(budgets.cases ?? {})) {
    const actual = report.cases?.[id];
    if (!actual) {
      failures.push(`${id}: missing from benchmark output.`);
      continue;
    }

    if (budget.checksum) {
      if (!actual.checksum) {
        failures.push(`${id}: missing checksum (expected ${budget.checksum}).`);
      } else if (actual.checksum !== budget.checksum) {
        failures.push(`${id}: checksum mismatch (expected ${budget.checksum}, got ${actual.checksum}).`);
      } else {
        checksPassed += 1;
      }
    }

    if (budget.counters) {
      for (const [metric, range] of Object.entries(budget.counters)) {
        const val = actual.counters?.[metric];
        if (!Number.isFinite(val)) {
          failures.push(`${id}: missing counter ${metric}.`);
          continue;
        }
        if (range.min !== undefined && val < range.min) {
          failures.push(`${id}: counter ${metric}=${val} < min ${range.min}.`);
          continue;
        }
        if (range.max !== undefined && val > range.max) {
          failures.push(`${id}: counter ${metric}=${val} > max ${range.max}.`);
          continue;
        }
        checksPassed += 1;
      }
    }

    if (Number.isFinite(budget.maxKbPerOp)) {
      const kb = actual.alloc?.kbPerOp;
      if (!Number.isFinite(kb)) {
        const msg = `${id}: missing alloc.kbPerOp measurement.`;
        if (sameRuntime) failures.push(msg);
        else advisories.push(msg);
      } else if (kb > budget.maxKbPerOp) {
        const msg = `${id}: alloc.kbPerOp=${kb.toFixed(2)} KB/op exceeds budget ceiling ${budget.maxKbPerOp.toFixed(2)} KB/op.`;
        if (sameRuntime) failures.push(msg);
        else advisories.push(msg);
      } else {
        checksPassed += 1;
      }
    }
  }

  return {
    ok: failures.length === 0,
    sameRuntime,
    failures,
    advisories,
    checksPassed
  };
}
