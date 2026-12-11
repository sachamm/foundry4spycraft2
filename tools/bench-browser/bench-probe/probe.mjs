/**
 * Local-only Foundry v14 instrumentation module for Mode B2 benchmarks.
 * Lives strictly under tools/bench-browser/bench-probe/ (never module/) and uses
 * defensive wrapping + WeakSet guards so minor Foundry updates degrade gracefully.
 */

const WRAPPED_FN = Symbol("sc2BenchWrapped");
const wrappedAppClasses = new WeakSet();
const activePhaseDepth = new WeakMap();

function enterPhase(instance, method) {
  if (!instance || typeof instance !== "object") return 0;
  let map = activePhaseDepth.get(instance);
  if (!map) {
    map = new Map();
    activePhaseDepth.set(instance, map);
  }
  const prev = map.get(method) ?? 0;
  map.set(method, prev + 1);
  return prev;
}

function exitPhase(instance, method) {
  const map = activePhaseDepth.get(instance);
  if (!map) return;
  const next = Math.max(0, (map.get(method) ?? 1) - 1);
  map.set(method, next);
}

function createMulberry32(seed = 0x51a7c4e2) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeProbeState() {
  return {
    hooks: {},
    lifecycleMs: {},
    enrichCalls: 0,
    enrichBytes: 0,
    enrichMs: 0,
    getIndexCalls: 0,
    getIndexMs: 0,
    getDocumentCalls: 0,
    getDocumentMs: 0,
    prepareDataCount: 0,
    prepareDataMs: 0,
    appRenderCalls: 0,
    appRenderMs: 0,
    appPhases: {
      _prepareContext: { calls: 0, ms: 0 },
      _renderHTML: { calls: 0, ms: 0 },
      _replaceHTML: { calls: 0, ms: 0 },
      _onRender: { calls: 0, ms: 0 }
    },
    byClass: {}
  };
}

let probe = makeProbeState();
let customRandomFn = null;
const bootTs = performance.now();

function touchPaint() {
  const bench = globalThis.__sc2Bench;
  if (!bench) return;
  if (typeof bench.schedulePaint === "function") bench.schedulePaint();
  else bench.touchPaint?.();
}

function touchActivity() {
  globalThis.__sc2Bench?.touchActivity?.();
}

function wrapMethod(target, name, makeWrapper) {
  if (!target || typeof target[name] !== "function") return false;
  const orig = target[name];
  if (orig[WRAPPED_FN]) return false;
  const wrapped = makeWrapper(orig);
  wrapped[WRAPPED_FN] = true;
  target[name] = wrapped;
  return true;
}

function recordClassPhase(className, phase, durMs) {
  const bucket = (probe.byClass[className] ??= {
    render: { calls: 0, ms: 0 },
    _prepareContext: { calls: 0, ms: 0 },
    _renderHTML: { calls: 0, ms: 0 },
    _replaceHTML: { calls: 0, ms: 0 },
    _onRender: { calls: 0, ms: 0 }
  });
  if (bucket[phase]) {
    bucket[phase].calls += 1;
    bucket[phase].ms += durMs;
  }
}

export function wrapAppClassPrototype(proto, fallbackName = "ApplicationV2") {
  if (!proto || wrappedAppClasses.has(proto)) return;
  wrappedAppClasses.add(proto);
  const className = proto.constructor?.name || fallbackName;
  for (const method of ["_prepareContext", "_renderHTML", "_replaceHTML", "_onRender"]) {
    wrapMethod(
      proto,
      method,
      orig =>
        function (...args) {
          // Only measure the outermost override call when subclasses invoke super.<method>().
          // Per-instance depth guard suppresses super-call double counting (note: overlapping non-nested async renders
          // on the same app instance share this guard and are collapsed into the outer measurement window).
          if (enterPhase(this, method) > 0) {
            try {
              const inner = orig.apply(this, args);
              if (inner && typeof inner.then === "function") {
                return inner.finally(() => exitPhase(this, method));
              }
              exitPhase(this, method);
              return inner;
            } catch (err) {
              exitPhase(this, method);
              throw err;
            }
          }

          const t0 = performance.now();
          let res;
          try {
            res = orig.apply(this, args);
          } catch (err) {
            const dt = performance.now() - t0;
            probe.appPhases[method].calls += 1;
            probe.appPhases[method].ms += dt;
            recordClassPhase(this?.constructor?.name || className, method, dt);
            exitPhase(this, method);
            throw err;
          }
          if (res && typeof res.then === "function") {
            return res.then(
              val => {
                const dt = performance.now() - t0;
                probe.appPhases[method].calls += 1;
                probe.appPhases[method].ms += dt;
                recordClassPhase(this?.constructor?.name || className, method, dt);
                exitPhase(this, method);
                return val;
              },
              err => {
                const dt = performance.now() - t0;
                probe.appPhases[method].calls += 1;
                probe.appPhases[method].ms += dt;
                recordClassPhase(this?.constructor?.name || className, method, dt);
                exitPhase(this, method);
                throw err;
              }
            );
          }
          const dt = performance.now() - t0;
          probe.appPhases[method].calls += 1;
          probe.appPhases[method].ms += dt;
          recordClassPhase(this?.constructor?.name || className, method, dt);
          exitPhase(this, method);
          return res;
        }
    );
  }
}

function installRngWrapper() {
  if (!globalThis.CONFIG?.Dice) return;
  wrapMethod(
    globalThis.CONFIG.Dice,
    "randomUniform",
    orig =>
      function (...args) {
        return customRandomFn ? customRandomFn() : orig.apply(this, args);
      }
  );
}

function installTopLevelWrappers() {
  const existing = globalThis.__SC2_BENCH__ ?? {};
  globalThis.__SC2_BENCH__ = {
    ...existing,
    installed: true,
    resetRng(seedOrFixed = null) {
      if (seedOrFixed === null || seedOrFixed === undefined) {
        customRandomFn = null;
      } else if (typeof seedOrFixed === "number" && seedOrFixed >= 0 && seedOrFixed < 1) {
        customRandomFn = () => seedOrFixed;
      } else {
        customRandomFn = createMulberry32(Number(seedOrFixed) || 0x51a7c4e2);
      }
      installRngWrapper();
    },
    resetStats() {
      probe = makeProbeState();
    },
    getStats() {
      return structuredClone(probe);
    }
  };

  if (globalThis.Hooks) {
    wrapMethod(
      globalThis.Hooks,
      "callAll",
      orig =>
        function (name, ...args) {
          probe.hooks[name] = (probe.hooks[name] ?? 0) + 1;
          if (["init", "setup", "ready", "spycraft2.ready"].includes(name) && !(name in probe.lifecycleMs)) {
            probe.lifecycleMs[name] = Number((performance.now() - bootTs).toFixed(3));
          }
          if (name === "renderApplicationV2" || name === "spycraft2.agentPrepared") {
            touchActivity();
          }
          const result = orig.call(this, name, ...args);
          if (name === "renderApplicationV2" || name === "spycraft2.agentPrepared") {
            touchPaint();
          }
          return result;
        }
    );
  }

  const textEditorImpl = globalThis.foundry?.applications?.ux?.TextEditor?.implementation;
  wrapMethod(
    textEditorImpl,
    "enrichHTML",
    orig =>
      function (content, ...rest) {
        const t0 = performance.now();
        const text = String(content ?? "");
        probe.enrichCalls += 1;
        probe.enrichBytes += text.length;
        const res = orig.call(this, content, ...rest);
        if (res && typeof res.then === "function") {
          return res.finally(() => {
            probe.enrichMs += performance.now() - t0;
          });
        }
        probe.enrichMs += performance.now() - t0;
        return res;
      }
  );

  const compendiumProto =
    globalThis.foundry?.documents?.collections?.CompendiumCollection?.prototype ??
    globalThis.CompendiumCollection?.prototype;
  wrapMethod(
    compendiumProto,
    "getIndex",
    orig =>
      function (...args) {
        const t0 = performance.now();
        probe.getIndexCalls += 1;
        const res = orig.apply(this, args);
        if (res && typeof res.then === "function") {
          return res.finally(() => {
            probe.getIndexMs += performance.now() - t0;
          });
        }
        probe.getIndexMs += performance.now() - t0;
        return res;
      }
  );
  wrapMethod(
    compendiumProto,
    "getDocument",
    orig =>
      function (...args) {
        const t0 = performance.now();
        probe.getDocumentCalls += 1;
        const res = orig.apply(this, args);
        if (res && typeof res.then === "function") {
          return res.finally(() => {
            probe.getDocumentMs += performance.now() - t0;
          });
        }
        probe.getDocumentMs += performance.now() - t0;
        return res;
      }
  );

  installRngWrapper();
}

function installSetupWrappers() {
  installRngWrapper();

  const actorProto = globalThis.CONFIG?.Actor?.documentClass?.prototype;
  wrapMethod(
    actorProto,
    "prepareData",
    orig =>
      function (...args) {
        const t0 = performance.now();
        probe.prepareDataCount += 1;
        try {
          return orig.apply(this, args);
        } finally {
          probe.prepareDataMs += performance.now() - t0;
        }
      }
  );

  const appV2Proto = globalThis.foundry?.applications?.api?.ApplicationV2?.prototype;
  wrapMethod(
    appV2Proto,
    "render",
    orig =>
      function (...args) {
        const proto = Object.getPrototypeOf(this);
        wrapAppClassPrototype(proto, this?.constructor?.name);
        const t0 = performance.now();
        probe.appRenderCalls += 1;
        touchActivity();
        const res = orig.apply(this, args);
        if (res && typeof res.then === "function") {
          return res.finally(() => {
            const dt = performance.now() - t0;
            probe.appRenderMs += dt;
            recordClassPhase(this?.constructor?.name || "ApplicationV2", "render", dt);
            touchPaint();
          });
        }
        const dt = performance.now() - t0;
        probe.appRenderMs += dt;
        recordClassPhase(this?.constructor?.name || "ApplicationV2", "render", dt);
        touchPaint();
        return res;
      }
  );

  const actorSheets = globalThis.CONFIG?.Actor?.sheetClasses ?? {};
  for (const typeMap of Object.values(actorSheets)) {
    for (const entry of Object.values(typeMap ?? {})) {
      if (entry?.cls?.prototype) wrapAppClassPrototype(entry.cls.prototype, entry.cls.name);
    }
  }
  const gcCls = globalThis.CONFIG?.ui?.gc;
  if (gcCls?.prototype) wrapAppClassPrototype(gcCls.prototype, gcCls.name);
  const chatCls = globalThis.CONFIG?.ui?.chat;
  if (chatCls?.prototype) wrapAppClassPrototype(chatCls.prototype, chatCls.name);

  if (globalThis.foundry?.nue?.Tour?.prototype) {
    globalThis.foundry.nue.Tour.prototype.start = async () => {};
  }
}

installTopLevelWrappers();
globalThis.Hooks?.once?.("setup", installSetupWrappers);
globalThis.Hooks?.once?.("ready", () => {
  if (globalThis.game?.spycraft2?.gc?.console?.constructor?.prototype) {
    wrapAppClassPrototype(globalThis.game.spycraft2.gc.console.constructor.prototype, "GCConsole");
  }
});
