/**
 * Track A Engine Suite: benchmarks computeAgent() across stress, pack, fixture,
 * polymorphic, and optional real-DataModel cases, plus node:inspector --breakdown.
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ENGINE_STEP_NAMES = new Set([
  "startPass",
  "deriveCareerLevels",
  "collectBonusSources",
  "deriveAttributes",
  "deriveSkillRanks",
  "deriveFeatList",
  "deriveOtherBonuses",
  "deriveFinalTotals",
  "deriveSkillTotals",
  "deriveFeatSlots",
  "deriveProficiencies",
  "deriveWealthAndGear",
  "deriveExperience",
  "deriveCoreAbilities",
  "settlePrerequisites"
]);

function fingerprintAgent(sys) {
  return (
    ((sys.level ?? 0) * 1000003 +
      (sys.bab ?? 0) * 1009 +
      (sys.defense?.total ?? 0) * 97 +
      (sys.vitality?.max ?? 0) * 31 +
      (sys.activeFeatNames?.length ?? 0) * 7 +
      (sys.skillTotals?.notice?.bonus ?? 0)) |
    0
  );
}

function checksumAgent(sys) {
  return JSON.stringify({
    level: sys.level,
    bab: sys.bab,
    defense: sys.defense?.total,
    fort: sys.saves?.fort?.total,
    ref: sys.saves?.ref?.total,
    will: sys.saves?.will?.total,
    vitality: sys.vitality?.max,
    wounds: sys.wounds?.max,
    feats: sys.activeFeatNames?.length,
    drained: sys.drainedState?.effectiveLevel ?? null
  });
}

export async function getEngineCases({ fixtures, targetRoot, shim }) {
  const { computeAgent } = await import(pathToFileURL(join(targetRoot, "module", "rules", "engine.mjs")).href);
  const cfg = fixtures.cfg;

  const singleCase = (id, fixtureKey, { useDrained = false } = {}) => {
    const raw = fixtures[fixtureKey];
    const drained = useDrained ? raw.flags?.spycraft2?.drained : undefined;
    return {
      id,
      suite: "engine",
      regime: "warm",
      preparePool(count) {
        return Array.from({ length: count }, () => ({
          sys: structuredClone(raw.system),
          items: structuredClone(raw.items),
          drained: drained ? structuredClone(drained) : undefined
        }));
      },
      run(input) {
        return computeAgent(input.sys, input.items, cfg, input.drained ? { drained: input.drained } : {});
      },
      fingerprint: res => fingerprintAgent(res),
      checksum: res => checksumAgent(res)
    };
  };

  const listCase = (id, entries, { useDrained = false } = {}) => ({
    id,
    suite: "engine",
    regime: "warm",
    preparePool(count) {
      return Array.from({ length: count }, () =>
        entries.map(entry => ({
          sys: structuredClone(entry.system),
          items: structuredClone(entry.items),
          opts:
            useDrained && entry.flags?.spycraft2?.drained
              ? { drained: structuredClone(entry.flags.spycraft2.drained) }
              : {}
        }))
      );
    },
    run(batch) {
      const results = new Array(batch.length);
      for (let i = 0; i < batch.length; i++) {
        const entry = batch[i];
        results[i] = computeAgent(entry.sys, entry.items, cfg, entry.opts);
      }
      return results;
    },
    fingerprint(results) {
      let acc = 0;
      for (const res of results) {
        acc = (Math.imul(acc, 31) + fingerprintAgent(res ?? {})) | 0;
      }
      return acc;
    },
    checksum: results => `[${results.map(res => checksumAgent(res ?? {})).join(",")}]`
  });

  const cases = [
    singleCase("engine/agent-l1", "agent-l1"),
    singleCase("engine/agent-l10", "agent-l10"),
    singleCase("engine/agent-l20-stress", "agent-l20-stress", { useDrained: true }),
    listCase("engine/pack-sample-agents", fixtures["pack-sample-agents"]),
    listCase("engine/engine-fixtures", fixtures["engine-fixtures"]),
    listCase(
      "engine/mixed-party-polymorphic",
      [
        fixtures["agent-l1"],
        fixtures["agent-l10"],
        fixtures["agent-l20-stress"],
        fixtures["pack-sample-agents"][0],
        fixtures["engine-fixtures"][0]
      ],
      { useDrained: true }
    )
  ];

  if (shim?.foundryMode === "real") {
    const models = await import(pathToFileURL(join(targetRoot, "module", "data", "_module.mjs")).href);
    const l20 = fixtures["agent-l20-stress"];
    cases.push({
      id: "engine/agent-l20-datamodel",
      suite: "engine",
      regime: "warm",
      preparePool(count) {
        return Array.from({ length: count }, () => ({
          sys: new models.actor.agent(structuredClone(l20.system)),
          items: structuredClone(l20.items),
          drained: structuredClone(l20.flags?.spycraft2?.drained)
        }));
      },
      run(input) {
        return computeAgent(input.sys, input.items, cfg, { drained: input.drained });
      },
      fingerprint: res => fingerprintAgent(res),
      checksum: res => checksumAgent(res)
    });
  }

  return cases;
}

/**
 * Attribute node:inspector CPU profile samples strictly to the innermost frame
 * matching one of engine.mjs's 15 private step functions.
 * @param {object} profile  CPUProfile returned by Profiler.stop
 */
export function attributeEngineBreakdown(profile) {
  const nodes = profile?.nodes ?? [];
  const samples = profile?.samples ?? [];
  const timeDeltas = profile?.timeDeltas ?? [];
  const nodeById = new Map();
  const parentById = new Map();

  for (const node of nodes) {
    nodeById.set(node.id, node);
    for (const childId of node.children ?? []) {
      parentById.set(childId, node.id);
    }
  }

  const stepCounts = Object.fromEntries([...ENGINE_STEP_NAMES].map(name => [name, 0]));
  let totalSamples = samples.length;
  let nonIdleSamples = 0;
  let otherNonIdleSamples = 0;

  for (const sampleId of samples) {
    const leaf = nodeById.get(sampleId);
    const leafName = leaf?.callFrame?.functionName;
    if (!leaf || leafName === "(idle)" || leafName === "(program)" || leafName === "(root)") {
      continue;
    }
    nonIdleSamples += 1;
    let cur = leaf;
    let matched = null;
    while (cur) {
      const fn = cur.callFrame?.functionName;
      const url = cur.callFrame?.url ?? "";
      if (fn && ENGINE_STEP_NAMES.has(fn) && url.endsWith("/module/rules/engine.mjs")) {
        matched = fn;
        break;
      }
      const pid = parentById.get(cur.id);
      cur = pid !== undefined ? nodeById.get(pid) : null;
    }
    if (matched) {
      stepCounts[matched] += 1;
    } else {
      otherNonIdleSamples += 1;
    }
  }

  const durationUs =
    Number.isFinite(profile?.endTime) && Number.isFinite(profile?.startTime)
      ? Math.max(0, profile.endTime - profile.startTime)
      : timeDeltas.reduce((sum, d) => sum + d, 0);
  const effectiveIntervalUs = totalSamples > 0 ? durationUs / totalSamples : 0;

  const steps = Object.entries(stepCounts)
    .map(([name, count]) => ({
      name,
      samples: count,
      pctOfNonIdle: nonIdleSamples > 0 ? (count / nonIdleSamples) * 100 : 0
    }))
    .sort((a, b) => b.samples - a.samples);

  return {
    totalSamples,
    nonIdleSamples,
    otherNonIdleSamples,
    durationMs: durationUs / 1000,
    effectiveIntervalUs,
    steps
  };
}
