/** Track A Cascades Suite: deterministic fan-out counters with min/max bounds and semantic state checksums. */
import { createHash } from "node:crypto";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function drainMacroAndMicrotasks() {
  for (let i = 0; i < 3; i++) {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}

const COUNTER_KEYS =
  "computeAgent prepareData actorReset sheetRender gcConsoleRender chatUpdateMessage actorUpdate embeddedLockCreates embeddedLockDeletes refreshCurrentFeatAcquisitions".split(
    " "
  );
const makeCounterBag = () => Object.fromEntries(COUNTER_KEYS.map(k => [k, 0]));
const dbGet = findFn => ({
  get: async (_cls, { query }) => {
    const found = findFn(query);
    return found ? [found] : [];
  }
});

export async function getCascadeCases({ fixtures, targetRoot, shim }) {
  const CollectionCtor = shim.FoundryCollection;
  const chatLog = fixtures["chat-log-200"];
  let runtime = null;

  async function ensureSystemBooted() {
    if (runtime) return runtime;
    const chatDomNodes = chatLog.map(msg => ({ dataset: { messageId: msg.id } }));
    const noop = () => {};
    globalThis.document = {
      addEventListener: noop,
      removeEventListener: noop,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: s => (s === ".chat-message[data-message-id]" ? chatDomNodes : []),
      body: { addEventListener: noop, removeEventListener: noop }
    };

    const load = p => import(pathToFileURL(join(targetRoot, ...p)).href);
    await load(["spycraft2.mjs"]);
    const models = await load(["module", "data", "_module.mjs"]);
    const { SpycraftActor } = await load(["module", "documents", "actor.mjs"]);
    const { queueResources } = await load(["module", "services", "transactions.mjs"]);
    const { LOCK_QUERY, lockQueryHandler } = await load(["module", "rules", "gm-locks.mjs"]);
    const { poolMaxPlan, poolRules, POOL_MAX_FLAG } = await load(["module", "rules", "pool-max.mjs"]);

    for (const h of ["init", "i18nInit", "ready"]) globalThis.Hooks.callAll(h);
    await drainMacroAndMicrotasks();

    const gmLockHandler = lockQueryHandler();
    globalThis.game.user.query = async (_n, payload) => gmLockHandler(payload);
    if (globalThis.CONFIG.queries?.[LOCK_QUERY]) globalThis.CONFIG.queries[LOCK_QUERY] = gmLockHandler;
    try {
      globalThis.game.settings.get("spycraft2", "lockMode");
    } catch {
      globalThis.game.settings.register("spycraft2", "lockMode", {
        scope: "world",
        config: true,
        type: String,
        default: "items"
      });
    }

    let activeBag = makeCounterBag();
    const wrapCount = (proto, method, key) => {
      const orig = proto[method];
      proto[method] = function (...args) {
        activeBag[key] += 1;
        return orig.apply(this, args);
      };
    };
    wrapCount(SpycraftActor.prototype, "prepareData", "prepareData");
    wrapCount(SpycraftActor.prototype, "reset", "actorReset");
    wrapCount(SpycraftActor.prototype, "refreshCurrentFeatAcquisitions", "refreshCurrentFeatAcquisitions");

    const worldSettingDocs = new Map();
    class SettingDoc {
      constructor(key, value) {
        this.id = `set-${key}`;
        this.key = key;
        this.value = value;
      }
      toObject() {
        return { id: this.id, key: this.key, value: structuredClone(this.value) };
      }
      updateSource(d) {
        if (d && "value" in d) this.value = structuredClone(d.value);
      }
    }
    SettingDoc.database = dbGet(({ key } = {}) => {
      if (!worldSettingDocs.has(key)) {
        let val = {};
        try {
          val = globalThis.game.settings.get("spycraft2", String(key).split(".")[1]);
        } catch {}
        worldSettingDocs.set(key, new SettingDoc(key, structuredClone(val)));
      }
      return worldSettingDocs.get(key);
    });

    const [origGet, origSet] = [globalThis.game.settings.get, globalThis.game.settings.set];
    const SNAP_KEYS = [
      "gcActionDice",
      "usagePeriods",
      "mission",
      "campaign",
      "lockMode",
      "usagePeriodReview",
      "conflicts",
      "sceneState"
    ];
    const readOpt = k => {
      try {
        return structuredClone(origGet("spycraft2", k));
      } catch {
        return undefined;
      }
    };
    const initialSettings = Object.fromEntries(SNAP_KEYS.map(k => [k, readOpt(k)]));
    const restoreSettings = async () => {
      for (const [k, v] of Object.entries(initialSettings)) {
        if (v !== undefined) await origSet("spycraft2", k, structuredClone(v));
      }
      worldSettingDocs.clear();
      globalThis.game.time.worldTime = 0;
    };
    globalThis.game.settings.get = (s, k, opts) => {
      const val = origGet(s, k);
      if (!opts?.document) return val;
      const doc = new SettingDoc(`${s}.${k}`, structuredClone(val));
      worldSettingDocs.set(`${s}.${k}`, doc);
      return doc;
    };
    globalThis.game.settings.set = async (s, k, val) => {
      const res = await origSet(s, k, val);
      worldSettingDocs.set(`${s}.${k}`, new SettingDoc(`${s}.${k}`, structuredClone(val)));
      globalThis.Hooks.callAll("updateSetting", { key: `${s}.${k}`, value: val });
      return res;
    };

    const makeLiveActor = (raw, { openSheet = false, isToken = false, token = null } = {}) => {
      const actor = shim.hydrateActor(raw, {
        ActorCtor: SpycraftActor,
        models,
        CollectionCtor,
        prepare: false,
        extra: { documentName: "Actor", isToken, token, ownership: { [globalThis.game.user.id]: 3 } }
      });
      actor.testUserPermission = () => true;
      actor.toObject = () => ({
        _id: actor.id,
        name: actor.name,
        type: actor.type,
        system: typeof actor.system.toObject === "function" ? actor.system.toObject() : structuredClone(actor.system),
        flags: structuredClone(actor.flags),
        items: actor.items.map(({ id, _id, name, type, system, flags }) => ({
          id,
          _id,
          name,
          type,
          system: structuredClone(system),
          flags: structuredClone(flags ?? {})
        }))
      });
      actor.updateSource = (patch = {}) => {
        if (patch.system) Object.assign(actor.system, structuredClone(patch.system));
        if (patch.flags) globalThis.foundry.utils.mergeObject(actor.flags, patch.flags, { inplace: true });
        return patch;
      };
      actor.update = async (patch = {}) => {
        activeBag.actorUpdate += 1;
        for (const [p, v] of Object.entries(patch)) globalThis.foundry.utils.setProperty(actor, p, structuredClone(v));
        return actor;
      };
      actor.createEmbeddedDocuments = async (_t, list = [], options = {}) => {
        const created = list.map(data => {
          if (data?.flags?.spycraft2?.resourceLock) activeBag.embeddedLockCreates += 1;
          const id = data._id ?? data.id ?? globalThis.foundry.utils.randomID();
          const item = Object.assign(new globalThis.Item(), structuredClone(data), {
            id,
            _id: id,
            uuid: `${actor.uuid}.Item.${id}`,
            parent: actor
          });
          actor.items.set(id, item);
          if (!options?.spycraft2Migration) globalThis.Hooks.callAll("createItem", item, options);
          return item;
        });
        actor.prepareData();
        return created;
      };
      actor.deleteEmbeddedDocuments = async (_t, ids = [], options = {}) => {
        const removed = [];
        for (const id of ids) {
          const existing = actor.items.get(id);
          if (!existing) continue;
          if (existing.flags?.spycraft2?.resourceLock) activeBag.embeddedLockDeletes += 1;
          actor.items.delete(id);
          removed.push(existing);
          globalThis.Hooks.callAll("deleteItem", existing, options);
        }
        actor.prepareData();
        return removed;
      };
      actor._sheet = openSheet
        ? {
            rendered: true,
            render() {
              activeBag.sheetRender += 1;
              return this;
            }
          }
        : null;
      return actor;
    };

    class StubScene {
      constructor(data) {
        Object.assign(this, data);
      }
    }
    SpycraftActor.database = dbGet(q => globalThis.game.actors.get(q?._id));
    StubScene.database = dbGet(q => globalThis.game.scenes.get(q?._id));

    const setupCascadeWorld = () => {
      globalThis.game.scenes.clear();
      globalThis.game.messages.clear();
      shim.clearUuids();
      const unlinkedTokens = [];
      const { combat, actors: actorsById } = shim.seedCombatWorld(fixtures, {
        CollectionCtor,
        prepareActors: false,
        makeActor(raw, idx) {
          const actor = makeLiveActor(raw, { openSheet: raw.type === "agent" && idx < 2 });
          shim.registerUuid(actor);
          if (raw.type === "npc") {
            const tokActor = makeLiveActor(
              { ...raw, id: `${raw.id}-tok`, uuid: `Scene.scene-bench-1.Token.tok-${idx}.Actor.${raw.id}-tok` },
              { isToken: false }
            );
            const tokenObj = { id: `tok-${idx}`, actorId: raw.id, actor: tokActor };
            tokActor.isToken = true;
            tokActor.token = tokenObj;
            unlinkedTokens.push(tokenObj);
          }
          return actor;
        }
      });

      const scene = new StubScene({
        id: "scene-bench-1",
        tokens: new CollectionCtor(unlinkedTokens.map(t => [t.id, t]))
      });
      for (const t of unlinkedTokens) t.parent = scene;
      globalThis.game.scenes.set(scene.id, scene);
      globalThis.canvas = { scene, tokens: { placeables: unlinkedTokens } };
      const settlePools = actor => {
        actor.prepareData();
        const patch = poolMaxPlan(actor.system, actor.flags?.spycraft2?.[POOL_MAX_FLAG], poolRules(actor.type));
        for (const [k, v] of Object.entries(patch)) globalThis.foundry.utils.setProperty(actor, k, structuredClone(v));
      };
      for (const actor of actorsById.values()) settlePools(actor);
      for (const t of unlinkedTokens) settlePools(t.actor);
      for (const msg of chatLog) globalThis.game.messages.set(msg.id, structuredClone(msg));
      globalThis.ui.chat = { updateMessage: () => (activeBag.chatUpdateMessage += 1) };
      globalThis.game.spycraft2.gc.console = { render: () => (activeBag.gcConsoleRender += 1) };
      return { combat, actorsById, scene };
    };

    runtime = {
      queueResources,
      setupCascadeWorld,
      restoreSettings,
      resetBag: () => (activeBag = makeCounterBag()),
      getBag: () => activeBag
    };
    return runtime;
  }

  const computeWorldChecksum = () => {
    const readOpt = k => {
      try {
        return globalThis.game.settings.get("spycraft2", k);
      } catch {
        return null;
      }
    };
    const c = globalThis.game.combat;
    const state = {
      combat: c ? [c.round, c.turn, c.combatant?.actorId ?? null] : null,
      actors: [...globalThis.game.actors.values()].map(a => [
        a.id,
        a.system.level ?? null,
        a.system.vitality?.value ?? null,
        a.system.actionDice?.value ?? null,
        a.items?.size ?? 0,
        a.items?.filter?.(it => it.type === "feat" && it.system?.acquisitionCheck?.ok === false).length ?? 0
      ]),
      settings: Object.fromEntries(
        ["lockMode", "gcActionDice", "usagePeriods", "mission", "campaign"].map(k => [k, readOpt(k)])
      )
    };
    return createHash("sha256").update(JSON.stringify(state)).digest("hex").slice(0, 24);
  };

  const prepareCascadeContext = async () => {
    const rt = await ensureSystemBooted();
    await rt.restoreSettings();
    const worldState = rt.setupCascadeWorld();
    await drainMacroAndMicrotasks();
    rt.resetBag();
    return { rt, worldState };
  };

  const runPreparedScenario = async ({ rt, worldState }, fn, assertions = {}) => {
    let calls = 0;
    const prev = globalThis.__sc2TrackComputeAgent;
    globalThis.__sc2TrackComputeAgent = (_opts, phase = "enter") => {
      if (phase === "enter") calls += 1;
    };
    try {
      await fn(worldState, rt);
      await drainMacroAndMicrotasks();
    } finally {
      globalThis.__sc2TrackComputeAgent = prev;
    }
    const counters = { ...rt.getBag(), computeAgent: calls };
    for (const [m, { min, max }] of Object.entries(assertions)) {
      const val = counters[m] ?? 0;
      if (min !== undefined && val < min) throw new Error(`Cascade assertion failed: ${m}=${val} < min ${min}`);
      if (max !== undefined && val > max) throw new Error(`Cascade assertion failed: ${m}=${val} > max ${max}`);
    }
    return { counters, stateChecksum: computeWorldChecksum() };
  };

  const cascadeCase = (id, bounds, execFn) => ({
    id,
    suite: "cascades",
    regime: "cascade",
    async: true,
    bounds,
    prepareOnce: () => ensureSystemBooted(),
    async preparePool(count) {
      const slot = await prepareCascadeContext();
      return Array.from({ length: Math.max(1, count | 0) }, () => slot);
    },
    async run(prepared) {
      return runPreparedScenario(prepared?.rt ? prepared : await prepareCascadeContext(), execFn, bounds);
    },
    fingerprint: res =>
      (res.counters.computeAgent * 131 +
        res.counters.prepareData * 31 +
        res.counters.actorReset * 17 +
        res.counters.sheetRender * 7 +
        res.counters.chatUpdateMessage) |
      0,
    checksum: res => res.stateChecksum,
    counters: res => res.counters
  });

  const b = spec => Object.fromEntries(Object.entries(spec).map(([k, [min, max]]) => [k, { min, max }]));

  return [
    cascadeCase(
      "cascades/combat-turn-advance",
      b({
        computeAgent: [100, 200],
        prepareData: [4, 8],
        actorReset: [4, 8],
        sheetRender: [2, 4],
        gcConsoleRender: [1, 3],
        chatUpdateMessage: [0, 0]
      }),
      async ({ combat }) => {
        combat.turn = (combat.turn + 1) % combat.turns.length;
        combat.combatant = combat.turns[combat.turn];
        globalThis.Hooks.callAll("updateCombat", combat, { turn: combat.turn });
        globalThis.Hooks.callAll("updateCombatant", combat.combatant, { initiative: combat.combatant.initiative });
        globalThis.Hooks.callAll("updateWorldTime", 6, 6);
      }
    ),
    cascadeCase(
      "cascades/document-mutations",
      b({
        computeAgent: [40, 120],
        prepareData: [4, 12],
        actorReset: [1, 4],
        sheetRender: [1, 3],
        embeddedLockCreates: [1, 4],
        embeddedLockDeletes: [1, 4],
        refreshCurrentFeatAcquisitions: [4, 12]
      }),
      async ({ actorsById }) => {
        const pm = actorsById.get(fixtures["pointman-teammate"].id);
        const l20 = actorsById.get(fixtures["agent-l20-stress"].id);
        const rep = l20.items.find(
          it => it.type === "feat" && !it.system.granted && l20.system.featStatus?.[it.id]?.ok === true
        );
        if (rep) {
          rep.system.acquiredAtLevel = l20.system.level;
          rep.system.acquisitionCheck = { ok: false };
        }
        globalThis.Hooks.callAll("updateActor", l20, { system: { vitality: { value: 25 } } }, {});
        globalThis.Hooks.callAll("updateActor", pm, { system: { progression: pm.system.progression } }, {});
        if (rep) {
          globalThis.Hooks.callAll("updateItem", rep, { system: {} });
          globalThis.Hooks.callAll("createItem", rep, {});
        }
      }
    ),
    cascadeCase(
      "cascades/transactions-lock-items",
      b({
        computeAgent: [100, 250],
        embeddedLockCreates: [1, 1],
        embeddedLockDeletes: [1, 1],
        actorUpdate: [1, 2],
        prepareData: [2, 4],
        refreshCurrentFeatAcquisitions: [1, 4]
      }),
      async ({ actorsById }, { queueResources }) => {
        await globalThis.game.settings.set("spycraft2", "lockMode", "items");
        const l20 = actorsById.get(fixtures["agent-l20-stress"].id);
        await queueResources([l20], async () => l20.update({ "system.actionDice.value": 3 }));
      }
    ),
    cascadeCase(
      "cascades/transactions-lock-gm",
      b({
        computeAgent: [0, 0],
        embeddedLockCreates: [0, 0],
        embeddedLockDeletes: [0, 0],
        actorUpdate: [1, 2],
        prepareData: [0, 1],
        refreshCurrentFeatAcquisitions: [0, 0]
      }),
      async ({ actorsById }, { queueResources }) => {
        await globalThis.game.settings.set("spycraft2", "lockMode", "gm");
        const l20 = actorsById.get(fixtures["agent-l20-stress"].id);
        await queueResources([l20], async () => l20.update({ "system.actionDice.value": 2 }));
        await globalThis.game.settings.set("spycraft2", "lockMode", "items");
      }
    ),
    cascadeCase(
      "cascades/setting-gc-action-dice",
      b({ sheetRender: [2, 4], chatUpdateMessage: [200, 200], gcConsoleRender: [1, 2] }),
      async () => {
        await globalThis.game.settings.set("spycraft2", "gcActionDice", { value: 5, max: 8, epoch: "initial" });
      }
    ),
    cascadeCase(
      "cascades/setting-usage-periods",
      b({
        computeAgent: [100, 200],
        actorReset: [20, 24],
        prepareData: [20, 24],
        sheetRender: [2, 4],
        gcConsoleRender: [1, 2]
      }),
      async () => {
        await globalThis.game.settings.set("spycraft2", "usagePeriods", {
          scene: "s2",
          session: "initial",
          mission: "initial",
          round: "initial"
        });
      }
    ),
    cascadeCase(
      "cascades/setting-gc-state-reset",
      b({
        computeAgent: [300, 500],
        actorReset: [60, 72],
        prepareData: [60, 72],
        sheetRender: [6, 12],
        gcConsoleRender: [3, 6]
      }),
      async () => {
        await globalThis.game.settings.set("spycraft2", "mission", { phase: "active", reset: true });
        await globalThis.game.settings.set("spycraft2", "campaign", {
          qualities: [{ name: "High Heat", active: true }]
        });
        await globalThis.game.settings.set("spycraft2", "usagePeriods", {
          scene: "s3",
          session: "s2",
          mission: "m2",
          round: "r2"
        });
      }
    )
  ];
}
