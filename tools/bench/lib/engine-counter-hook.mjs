/**
 * Optional load-time counter hook for exact computeAgent() invocation / pass / sub-call accounting.
 * Installed ONLY inside dedicated counter / cascade workers, never in timing, alloc, or profile workers.
 */
import { createRequire } from "node:module";

let hookInstalled = false;

export function installEngineCounterHook() {
  if (hookInstalled) return;
  const { registerHooks } = createRequire(import.meta.url)("node:module");
  if (typeof registerHooks !== "function") {
    throw new Error("Engine counter instrumentation requires Node >= 22.15 / 23.5 (module.registerHooks).");
  }
  hookInstalled = true;
  registerHooks({
    load(url, context, nextLoad) {
      const res = nextLoad(url, context);
      if (url.endsWith("/module/rules/engine.mjs") && res.format === "module" && res.source) {
        const text = typeof res.source === "string" ? res.source : Buffer.from(res.source).toString("utf8");
        const needle = "export function computeAgent(sys, givenItems, cfg, options = {}) {";
        const needleIdx = text.indexOf(needle);
        const tailMatch =
          needleIdx >= 0 ? text.slice(needleIdx).match(/return settlePrerequisites\(state\);\r?\n\}/) : null;
        if (needleIdx < 0 || !tailMatch || text.indexOf(needle, needleIdx + 1) >= 0) {
          throw new Error("Failed to instrument computeAgent() in module/rules/engine.mjs: signature or tail changed.");
        }
        const eol = tailMatch[0].includes("\r\n") ? "\r\n" : "\n";
        const patched =
          text.slice(0, needleIdx) +
          `${needle} globalThis.__sc2TrackComputeAgent?.(options, "enter"); try {` +
          text
            .slice(needleIdx + needle.length)
            .replace(
              tailMatch[0],
              `return settlePrerequisites(state); } finally { globalThis.__sc2TrackComputeAgent?.(options, "exit"); }${eol}}`
            );
        return { ...res, source: patched, shortCircuit: true };
      }
      return res;
    }
  });
}

export function withEngineCallCounter(fn) {
  let totalCalls = 0;
  let primaryPasses = 0;
  let subCalls = 0;
  let stack = [];

  const prev = globalThis.__sc2TrackComputeAgent;
  globalThis.__sc2TrackComputeAgent = (options, phase = "enter") => {
    if (phase === "exit") {
      stack.pop();
      return;
    }
    totalCalls += 1;
    const isFixedPointStep = (options?.pass ?? 0) > 0 || Boolean(options?.drainedProjection);
    const inSubCall = stack.some(frame => frame.isSubCall) || (stack.length > 0 && !isFixedPointStep);
    stack.push({ isSubCall: inSubCall });
    if (inSubCall) {
      subCalls += 1;
    } else {
      primaryPasses += 1;
    }
  };

  try {
    const result = fn();
    return {
      result,
      counters: {
        computeAgentCalls: totalCalls,
        passes: primaryPasses,
        subCalls
      }
    };
  } finally {
    globalThis.__sc2TrackComputeAgent = prev;
  }
}
