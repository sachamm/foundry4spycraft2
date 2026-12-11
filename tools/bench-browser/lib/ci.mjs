/**
 * Deterministic CI Browser Gate evaluator and `tools/bench/ci-budgets.json` ("browser" section) updater.
 * Enforces Track B1 1-iteration Chrome Trace FSL count (sliced to sc2:start..sc2:end & module/)
 * and DOM Nodes (+10% headroom), while preserving Track A's Node CI budgets in the same file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export const BROWSER_CI_CASE_IDS = new Set([
  "b1/agent-sheet-l20",
  "b1/npc-and-gc-console",
  "b1/roll-dialogs-space",
  "b1/chat-log-200",
  "b1/chat-search",
  "b1/ui-tooltips",
  "b1/token-movement",
  "b1/browser"
]);

export function chromiumMajorVersion(chromiumVersion = "") {
  const m = String(chromiumVersion ?? "").match(/(\d+)/);
  return m ? Number(m[1]) : null;
}

export function buildBrowserCiBudgets(
  report,
  { headroomPct = 10, nodeSlack = 8, requiredCaseIds = BROWSER_CI_CASE_IDS } = {}
) {
  if (requiredCaseIds) {
    for (const id of requiredCaseIds) {
      const entry = report.cases?.[id];
      if (!entry) throw new Error(`Incomplete browser benchmark report: missing CI case '${id}'.`);
      if (!entry.checksum) throw new Error(`Incomplete browser benchmark report: missing checksum for '${id}'.`);
      if (!Number.isFinite(entry.trace?.fsl?.moduleCount)) {
        throw new Error(`Incomplete browser benchmark report: missing trace.fsl.moduleCount for '${id}'.`);
      }
      if (!Number.isFinite(entry.dom?.nodes) || entry.dom.nodes <= 0) {
        throw new Error(`Incomplete browser benchmark report: missing dom.nodes for '${id}'.`);
      }
    }
  }

  const factor = 1 + headroomPct / 100;
  const cases = {};

  for (const [id, entry] of Object.entries(report.cases ?? {})) {
    const fslCount = entry.trace?.fsl?.moduleCount;
    const nodes = entry.dom?.nodes;
    const budget = {};
    if (entry.checksum) budget.checksum = entry.checksum;
    if (Number.isFinite(fslCount)) {
      budget.fslCount = fslCount;
      budget.maxFslCount = Math.ceil(fslCount * factor);
    }
    if (Number.isFinite(nodes)) {
      budget.nodes = nodes;
      budget.maxNodes = Math.ceil(nodes * factor) + nodeSlack;
    }
    if (Object.keys(budget).length > 0) cases[id] = budget;
  }

  return {
    schemaVersion: 1,
    chromiumMajor: chromiumMajorVersion(report.env?.chromium),
    foundryCss: Boolean(report.env?.foundryCss),
    headroomPct,
    nodeSlack,
    updatedAt: new Date().toISOString(),
    cases
  };
}

export function loadBrowserCiBudgets(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`CI budgets file not found: ${filePath}. Run npm run bench:ci:browser:update to create it.`);
  }
  const parsed = JSON.parse(readFileSync(filePath, "utf8"));
  if (!parsed?.browser?.cases) {
    throw new Error(`Browser CI budgets missing in ${filePath}. Run npm run bench:ci:browser:update to create them.`);
  }
  return parsed.browser;
}

export function saveBrowserCiBudgets(filePath, browserBudgets) {
  mkdirSync(dirname(filePath), { recursive: true });
  const existing = existsSync(filePath) ? JSON.parse(readFileSync(filePath, "utf8")) : { schemaVersion: 1, cases: {} };
  const merged = { ...existing, browser: browserBudgets };
  const meta = Object.entries(merged)
    .filter(([k]) => k !== "cases" && k !== "browser")
    .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  const nodeCases = Object.entries(merged.cases ?? {}).map(
    ([id, cfg]) => `    ${JSON.stringify(id)}: ${JSON.stringify(cfg)}`
  );
  const bMeta = Object.entries(browserBudgets)
    .filter(([k]) => k !== "cases")
    .map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  const bCases = Object.entries(browserBudgets.cases ?? {}).map(
    ([id, cfg]) => `      ${JSON.stringify(id)}: ${JSON.stringify(cfg)}`
  );
  const browserBlock = `  "browser": {\n${bMeta.join(",\n")},\n    "cases": {\n${bCases.join(",\n")}\n    }\n  }`;
  const parts = [];
  if (meta.length) parts.push(meta.join(",\n"));
  parts.push(`  "cases": {\n${nodeCases.join(",\n")}\n  }`);
  parts.push(browserBlock);
  writeFileSync(filePath, `{\n${parts.join(",\n")}\n}\n`, "utf8");
}

/**
 * Evaluate a Track B1 report against `tools/bench/ci-budgets.json` (`browser` section).
 * Returns `{ ok, failures, advisories, checksPassed }`.
 */
export function evaluateBrowserCiGate(report, browserBudgets, currentEnv = report.env ?? {}) {
  const failures = [];
  const advisories = [];
  let checksPassed = 0;

  const curChromiumMajor = chromiumMajorVersion(currentEnv.chromium);
  if (
    Number.isFinite(browserBudgets.chromiumMajor) &&
    Number.isFinite(curChromiumMajor) &&
    curChromiumMajor !== browserBudgets.chromiumMajor
  ) {
    advisories.push(
      `Chromium major differs (budget ${browserBudgets.chromiumMajor}, current ${curChromiumMajor}): DOM Nodes may reflect engine differences.`
    );
  }

  if (
    typeof browserBudgets.foundryCss === "boolean" &&
    typeof currentEnv.foundryCss === "boolean" &&
    browserBudgets.foundryCss !== currentEnv.foundryCss
  ) {
    failures.push(
      `foundryCss mismatch: budget expects foundry2.css=${browserBudgets.foundryCss}, got ${currentEnv.foundryCss}.`
    );
  }

  for (const [id, budget] of Object.entries(browserBudgets.cases ?? {})) {
    const actual = report.cases?.[id];
    if (!actual) {
      failures.push(`${id}: missing from browser benchmark output.`);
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

    if (Number.isFinite(budget.maxFslCount)) {
      const fsl = actual.trace?.fsl?.moduleCount;
      if (!Number.isFinite(fsl)) {
        failures.push(`${id}: missing trace.fsl.moduleCount.`);
      } else if (fsl > budget.maxFslCount) {
        failures.push(`${id}: module FSL count=${fsl} exceeds budget max ${budget.maxFslCount}.`);
      } else {
        checksPassed += 1;
      }
    }

    if (Number.isFinite(budget.maxNodes)) {
      const nodes = actual.dom?.nodes;
      if (!Number.isFinite(nodes)) {
        failures.push(`${id}: missing dom.nodes.`);
      } else if (nodes > budget.maxNodes) {
        failures.push(`${id}: DOM Nodes=${nodes} exceeds budget max ${budget.maxNodes}.`);
      } else {
        checksPassed += 1;
      }
    }
  }

  return {
    ok: failures.length === 0,
    failures,
    advisories,
    checksPassed
  };
}
