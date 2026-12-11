/**
 * Track A Cascades Suite (Deterministic Fan-Out Accounting):
 * Drains both setTimeout(0) macrotasks and microtasks; stubs .chat-message[data-message-id]
 * (200 entries); exercises combat turn/round advance, document mutations, queueResources
 * lockMode: "items" vs. "gm", and setting updates (gcActionDice, usagePeriods, gc/state).
 * Reports exact fan-out counters with explicit min + max bounds and checksums.
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export async function drainMacroAndMicrotasks() {
  for (let i = 0; i < 3; i++) {
    await Promise.resolve();
    await new Promise(resolve => setTimeout(resolve, 0));
  }
}

export async function getCascadeCases({ fixtures, targetRoot, shim }) {
  const CollectionCtor = shim.FoundryCollection;
  const chatLog = fixtures["chat-log-200"];
  const combat12 = fixtures["combat-12"];

  let runtime = null;

  const makeCounterBag = () => ({
    computeAgent: 0,
    prepareData: 0,
    actorReset: 0,
    sheetRender: 0,
    gcConsoleRender: 0,
    chatUpdateMessage: 0,
    actorUpdate: 0,
    embeddedLockCreates: 0,
    embeddedLockDeletes: 0,
    refreshCurrentFeatAcquisitions: 0
  });

  async function ensureSystemBooted() {
    if (runtime) return runtime;

    // Pure-JS stub for document.querySelectorAll('.chat-message[data-message-id]') and hook event registration.
    const chatDomNodes = chatLog.map(msg => ({ dataset: { messageId: msg.id } }));
    globalThis.document = {
      addEventListener() {},
      removeEventListener() {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: selector => (selector === ".chat-message[data-message-id]" ? chatDomNodes : []),
      body: { addEventListener() {}, removeEventListener() {} }
    };

    await import(pathToFileURL(join(targetRoot, "spycraft2.mjs")).href);
    const models = await import(pathToFileURL(join(targetRoot, "module", "data", "_module.mjs")).href);
    const { SpycraftActor } = await import(pathToFileURL(join(targetRoot, "module", "documents", "actor.mjs")).href);
    const { queueResources } = await import(
      pathToFileURL(join(targetRoot, "module", "services", "transactions.mjs")).href
    );
    const { LOCK_QUERY, lockQueryHandler } = await import(
      pathToFileURL(join(targetRoot, "module", "rules", "gm-locks.mjs")).href
    );
    const { poolMaxPlan, poolRules, POOL_MAX_FLAG } = await import(
      pathToFileURL(join(targetRoot, "module", "rules", "pool-max.mjs")).href
    );

    globalThis.Hooks.callAll("init");
    globalThis.Hooks.callAll("i18nInit");
    globalThis.Hooks.callAll("ready");
    await drainMacroAndMicrotasks();

    const gmLockHandler = lockQueryHandler();
    const gmUser = globalThis.game.user;
    gmUser.query = async (_name, payload) => gmLockHandler(payload);
    if (globalThis.CONFIG.queries?.[LOCK_QUERY]) {
      globalThis.CONFIG.queries[LOCK_QUERY] = gmLockHandler;
    }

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
    const resetBag = () => {
      activeBag = makeCounterBag();
    };

    const origPrepareData = SpycraftActor.prototype.prepareData;
    SpycraftActor.prototype.prepareData = function (...args) {
      activeBag.prepareData += 1;
      return origPrepareData.apply(this, args);
    };
    const origReset = SpycraftActor.prototype.reset;
    SpycraftActor.prototype.reset = function (...args) {
      activeBag.actorReset += 1;
      return origReset.apply(this, args);
    };
    const origRefreshFeatAcq = SpycraftActor.prototype.refreshCurrentFeatAcquisitions;
    SpycraftActor.prototype.refreshCurrentFeatAcquisitions = function (...args) {
      activeBag.refreshCurrentFeatAcquisitions += 1;
      return origRefreshFeatAcq.apply(this, args);
    };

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
      updateSource(data) {
        if (data && "value" in data) this.value = structuredClone(data.value);
      }
    }
    SettingDoc.database = {
      get: async (_cls, { query }) => {
        const key = query?.key;
        if (!worldSettingDocs.has(key)) {
          const [, settingKey] = String(key).split(".");
          let val = {};
          try {
            val = globalThis.game.settings.get("spycraft2", settingKey);
          } catch {}
          worldSettingDocs.set(key, new SettingDoc(key, structuredClone(val)));
        }
        return [worldSettingDocs.get(key)];
      }
    };

    const origGetSetting = globalThis.game.settings.get;
    globalThis.game.settings.get = (scope, key, opts) => {
      const val = origGetSetting(scope, key);
      if (opts?.document) {
        const fullKey = `${scope}.${key}`;
        const doc = new SettingDoc(fullKey, structuredClone(val));
        worldSettingDocs.set(fullKey, doc);
        return doc;
      }
      return val;
    };
    const origSetSetting = globalThis.game.settings.set;
    globalThis.game.settings.set = async (scope, key, value) => {
      const res = await origSetSetting(scope, key, value);
      worldSettingDocs.set(`${scope}.${key}`, new SettingDoc(`${scope}.${key}`, structuredClone(value)));
      globalThis.Hooks.callAll("updateSetting", { key: `${scope}.${key}`, value });
      return res;
    };

    const makeLiveActor = (raw, { openSheet = false, isToken = false, token = null } = {}) => {
      const actor = new SpycraftActor({
        id: raw.id,
        _id: raw.id,
        uuid: raw.uuid,
        name: raw.name,
        type: raw.type,
        documentName: "Actor",
        img: raw.img,
        flags: structuredClone(raw.flags ?? {}),
        statuses: new Set(raw.statuses ?? []),
        effects: new CollectionCtor(),
        isOwner: true,
        hasPlayerOwner: raw.type === "agent",
        isToken,
        token,
        _source: { system: structuredClone(raw.system) },
        ownership: { [globalThis.game.user.id]: 3 }
      });
      actor.testUserPermission = () => true;
      actor.toObject = () => ({
        _id: actor.id,
        name: actor.name,
        type: actor.type,
        system: typeof actor.system.toObject === "function" ? actor.system.toObject() : structuredClone(actor.system),
        flags: structuredClone(actor.flags),
        items: actor.items.map(it => ({
          id: it.id,
          _id: it._id,
          name: it.name,
          type: it.type,
          system: structuredClone(it.system),
          flags: structuredClone(it.flags ?? {})
        }))
      });
      actor.updateSource = (patch = {}) => {
        if (patch.system) Object.assign(actor.system, structuredClone(patch.system));
        if (patch.flags) globalThis.foundry.utils.mergeObject(actor.flags, patch.flags, { inplace: true });
        return patch;
      };
      actor.update = async (patch = {}) => {
        activeBag.actorUpdate += 1;
        for (const [path, val] of Object.entries(patch)) {
          globalThis.foundry.utils.setProperty(actor, path, structuredClone(val));
        }
        return actor;
      };
      actor.createEmbeddedDocuments = async (_type, list = [], options = {}) => {
        const created = [];
        for (const data of list) {
          const isLock = Boolean(data?.flags?.spycraft2?.resourceLock);
          if (isLock) activeBag.embeddedLockCreates += 1;
          const id = data._id ?? data.id ?? globalThis.foundry.utils.randomID();
          const item = Object.assign(new globalThis.Item(), structuredClone(data), {
            id,
            _id: id,
            uuid: `${actor.uuid}.Item.${id}`,
            parent: actor
          });
          actor.items.set(id, item);
          created.push(item);
          if (!options?.spycraft2Migration) globalThis.Hooks.callAll("createItem", item, options);
        }
        actor.prepareData();
        return created;
      };
      actor.deleteEmbeddedDocuments = async (_type, ids = [], options = {}) => {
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

      actor.items = new CollectionCtor(
        raw.items.map(it => [it.id, Object.assign(new globalThis.Item(), structuredClone(it), { parent: actor })])
      );
      const ModelCtor = models.actor[raw.type];
      actor.system = Object.assign(new ModelCtor(), structuredClone(raw.system), {
        parent: actor,
        _source: structuredClone(raw.system)
      });
      return actor;
    };

    SpycraftActor.database = {
      get: async (_cls, { query }) => {
        const id = query?._id;
        const found = globalThis.game.actors.get(id);
        return found ? [found] : [];
      }
    };

    class StubScene {
      constructor(data) {
        Object.assign(this, data);
      }
    }
    StubScene.database = {
      get: async (_cls, { query }) => {
        const id = query?._id;
        const found = globalThis.game.scenes.get(id);
        return found ? [found] : [];
      }
    };

    const setupCascadeWorld = () => {
      globalThis.game.actors.clear();
      globalThis.game.combats.clear();
      globalThis.game.scenes.clear();
      globalThis.game.messages.clear();
      shim.clearUuids();

      const actorsById = new Map();
      const unlinkedTokens = [];

      for (const [idx, raw] of fixtures["combat-actors"].entries()) {
        const openSheet = raw.type === "agent" && idx < 2;
        const actor = makeLiveActor(raw, { openSheet });
        globalThis.game.actors.set(actor.id, actor);
        actorsById.set(actor.id, actor);
        shim.registerUuid(actor);

        if (raw.type === "npc") {
          const tokActor = makeLiveActor(
            { ...raw, id: `${raw.id}-tok`, uuid: `Scene.scene-bench-1.Token.tok-${idx}.Actor.${raw.id}-tok` },
            { isToken: false }
          );
          const tokenObj = {
            id: `tok-${idx}`,
            actorId: raw.id,
            actor: tokActor
          };
          tokActor.isToken = true;
          tokActor.token = tokenObj;
          unlinkedTokens.push(tokenObj);
        }
      }

      const scene = new StubScene({
        id: "scene-bench-1",
        tokens: new CollectionCtor(unlinkedTokens.map(t => [t.id, t]))
      });
      for (const t of unlinkedTokens) t.parent = scene;
      globalThis.game.scenes.set(scene.id, scene);
      globalThis.canvas = {
        scene,
        tokens: { placeables: unlinkedTokens }
      };

      const turns = combat12.combatants.map(c => ({
        id: c.id,
        actor: actorsById.get(c.actorId),
        actorId: c.actorId,
        initiative: c.initiative,
        hasPlayerOwner: c.hasPlayerOwner,
        isDefeated: c.isDefeated,
        flags: structuredClone(c.flags ?? {})
      }));
      const combat = {
        id: combat12.id,
        _id: combat12.id,
        uuid: `Combat.${combat12.id}`,
        round: combat12.round,
        turn: combat12.turn,
        started: true,
        turns,
        combatants: new CollectionCtor(turns.map(t => [t.id, t])),
        combatant: turns[combat12.turn]
      };
      for (const t of turns) {
        t.parent = combat;
        t.combat = combat;
      }
      globalThis.game.combats.set(combat.id, combat);
      globalThis.game.combat = combat;

      const settlePools = actor => {
        actor.prepareData();
        const patch = poolMaxPlan(actor.system, actor.flags?.spycraft2?.[POOL_MAX_FLAG], poolRules(actor.type));
        for (const [k, v] of Object.entries(patch)) {
          globalThis.foundry.utils.setProperty(actor, k, structuredClone(v));
        }
      };

      for (const actor of actorsById.values()) settlePools(actor);
      for (const t of unlinkedTokens) settlePools(t.actor);

      for (const msg of chatLog) {
        globalThis.game.messages.set(msg.id, structuredClone(msg));
      }

      globalThis.ui.chat = {
        updateMessage: () => {
          activeBag.chatUpdateMessage += 1;
        }
      };
      globalThis.game.spycraft2.gc.console = {
        render: () => {
          activeBag.gcConsoleRender += 1;
        }
      };

      return { combat, actorsById, scene };
    };

    runtime = {
      queueResources,
      setupCascadeWorld,
      resetBag,
      getBag: () => activeBag
    };
    return runtime;
  }

  const prepareCascadeContext = async () => {
    const rt = await ensureSystemBooted();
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

    const result = { ...rt.getBag(), computeAgent: calls };

    for (const [metric, bounds] of Object.entries(assertions)) {
      const val = result[metric] ?? 0;
      if (bounds.min !== undefined && val < bounds.min) {
        throw new Error(`Cascade assertion failed: ${metric}=${val} < min ${bounds.min}`);
      }
      if (bounds.max !== undefined && val > bounds.max) {
        throw new Error(`Cascade assertion failed: ${metric}=${val} > max ${bounds.max}`);
      }
    }
    return result;
  };

  const cascadeCase = (id, bounds, execFn) => ({
    id,
    suite: "cascades",
    regime: "cascade",
    async: true,
    bounds,
    async prepareOnce() {
      await ensureSystemBooted();
    },
    async preparePool(count) {
      const n = Math.max(1, count | 0);
      const slot = await prepareCascadeContext();
      return Array.from({ length: n }, () => slot);
    },
    async run(prepared) {
      const ctx = prepared?.rt ? prepared : await prepareCascadeContext();
      return runPreparedScenario(ctx, execFn, bounds);
    },
    fingerprint: bag =>
      (bag.computeAgent * 131 +
        bag.prepareData * 31 +
        bag.actorReset * 17 +
        bag.sheetRender * 7 +
        bag.chatUpdateMessage) |
      0,
    checksum: bag => JSON.stringify(bag),
    counters: bag => bag
  });

  return [
    cascadeCase(
      "cascades/combat-turn-advance",
      {
        computeAgent: { min: 100, max: 200 },
        prepareData: { min: 4, max: 8 },
        actorReset: { min: 4, max: 8 },
        sheetRender: { min: 2, max: 4 },
        gcConsoleRender: { min: 1, max: 3 },
        chatUpdateMessage: { min: 0, max: 0 }
      },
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
      {
        computeAgent: { min: 40, max: 120 },
        prepareData: { min: 4, max: 12 },
        actorReset: { min: 1, max: 4 },
        sheetRender: { min: 1, max: 3 },
        embeddedLockCreates: { min: 1, max: 4 },
        embeddedLockDeletes: { min: 1, max: 4 },
        refreshCurrentFeatAcquisitions: { min: 4, max: 12 }
      },
      async ({ actorsById }) => {
        const pm = actorsById.get(fixtures["pointman-teammate"].id);
        const l20 = actorsById.get(fixtures["agent-l20-stress"].id);
        const repairable = l20.items.find(
          it => it.type === "feat" && !it.system.granted && l20.system.featStatus?.[it.id]?.ok === true
        );
        if (repairable) {
          repairable.system.acquiredAtLevel = l20.system.level;
          repairable.system.acquisitionCheck = { ok: false };
        }
        globalThis.Hooks.callAll("updateActor", l20, { system: { vitality: { value: 25 } } }, {});
        globalThis.Hooks.callAll("updateActor", pm, { system: { progression: pm.system.progression } }, {});
        if (repairable) {
          globalThis.Hooks.callAll("updateItem", repairable, { system: {} });
          globalThis.Hooks.callAll("createItem", repairable, {});
        }
      }
    ),
    cascadeCase(
      "cascades/transactions-lock-items",
      {
        computeAgent: { min: 100, max: 250 },
        embeddedLockCreates: { min: 1, max: 1 },
        embeddedLockDeletes: { min: 1, max: 1 },
        actorUpdate: { min: 1, max: 2 },
        prepareData: { min: 2, max: 4 },
        refreshCurrentFeatAcquisitions: { min: 1, max: 4 }
      },
      async ({ actorsById }, { queueResources }) => {
        await globalThis.game.settings.set("spycraft2", "lockMode", "items");
        const l20 = actorsById.get(fixtures["agent-l20-stress"].id);
        await queueResources([l20], async () => {
          await l20.update({ "system.actionDice.value": 3 });
        });
      }
    ),
    cascadeCase(
      "cascades/transactions-lock-gm",
      {
        computeAgent: { min: 0, max: 0 },
        embeddedLockCreates: { min: 0, max: 0 },
        embeddedLockDeletes: { min: 0, max: 0 },
        actorUpdate: { min: 1, max: 2 },
        prepareData: { min: 0, max: 1 },
        refreshCurrentFeatAcquisitions: { min: 0, max: 0 }
      },
      async ({ actorsById }, { queueResources }) => {
        await globalThis.game.settings.set("spycraft2", "lockMode", "gm");
        const l20 = actorsById.get(fixtures["agent-l20-stress"].id);
        await queueResources([l20], async () => {
          await l20.update({ "system.actionDice.value": 2 });
        });
        await globalThis.game.settings.set("spycraft2", "lockMode", "items");
      }
    ),
    cascadeCase(
      "cascades/setting-gc-action-dice",
      {
        sheetRender: { min: 2, max: 4 },
        chatUpdateMessage: { min: 200, max: 200 },
        gcConsoleRender: { min: 1, max: 2 }
      },
      async () => {
        await globalThis.game.settings.set("spycraft2", "gcActionDice", { value: 5, max: 8, epoch: "initial" });
      }
    ),
    cascadeCase(
      "cascades/setting-usage-periods",
      {
        computeAgent: { min: 100, max: 200 },
        actorReset: { min: 20, max: 24 },
        prepareData: { min: 20, max: 24 },
        sheetRender: { min: 2, max: 4 },
        gcConsoleRender: { min: 1, max: 2 }
      },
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
      {
        computeAgent: { min: 300, max: 500 },
        actorReset: { min: 60, max: 72 },
        prepareData: { min: 60, max: 72 },
        sheetRender: { min: 6, max: 12 },
        gcConsoleRender: { min: 3, max: 6 }
      },
      async () => {
        await globalThis.game.settings.set("spycraft2", "mission", { active: true, threatLevel: 12, qualities: [] });
        await globalThis.game.settings.set("spycraft2", "campaign", { qualities: ["tense"] });
        await globalThis.game.settings.set("spycraft2", "organizations", { org1: { name: "Bench Org", tools: 1 } });
      }
    )
  ];
}
