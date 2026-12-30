import { parentPort, threadId, workerData } from "node:worker_threads";
import { escapeHTML } from "./fake-foundry.mjs";

let nextReqId = 1;
const pending = new Map();

parentPort.on("message", msg => {
  if (msg?.type === "rpc-res") {
    const waiter = pending.get(msg.id);
    if (!waiter) return;
    pending.delete(msg.id);
    if (msg.error) waiter.reject(new Error(msg.error));
    else waiter.resolve(msg.result);
  }
});

function rpc(op, payload = {}) {
  return new Promise((resolve, reject) => {
    const id = nextReqId++;
    pending.set(id, { resolve, reject });
    parentPort.postMessage({ type: "rpc-req", id, op, payload });
  });
}

let cachedSetting = { version: 1, seq: 0, touchSeq: 0, entries: {}, eventIndex: {} };
let cachedUsers = [];
let cachedMessages = new Map();
let cachedActors = new Map();
let currentNow = 200_000;
const warnings = [];
const infos = [];
const renderedControls = new Map();
let nextRenderedId = 1;

Date.now = () => currentNow;

function makeMessageProxy(id, snapshot) {
  const proxy = {
    id,
    uuid: `ChatMessage.${id}`,
    flavor: snapshot.flavor ?? "Attack",
    flags: { spycraft2: structuredClone(snapshot.flags?.spycraft2 ?? {}) },
    update: async patch => {
      const updated = await rpc("message.update", { id, patch });
      proxy.flags = { spycraft2: structuredClone(updated.flags.spycraft2) };
      cachedMessages.set(id, proxy);
      return proxy;
    }
  };
  return proxy;
}

function makeActorProxy(snapshot) {
  const statuses = new Set(snapshot.statuses ?? []);
  let cachedEffects = [];
  const rebuildEffects = () => {
    cachedEffects = [...statuses].map(s => ({
      id: `eff-${s}`,
      name: s,
      statuses: new Set([s]),
      active: true,
      disabled: false,
      isSuppressed: false,
      toObject: () => ({ _id: `eff-${s}`, name: s, statuses: [s] })
    }));
  };
  rebuildEffects();
  const actor = {
    id: snapshot.id,
    uuid: snapshot.uuid,
    name: snapshot.name,
    type: snapshot.type,
    isOwner: true,
    statuses,
    get effects() {
      return cachedEffects;
    },
    get appliedEffects() {
      return cachedEffects;
    },
    items: [],
    flags: { spycraft2: {} },
    system: structuredClone(snapshot.system ?? {}),
    toObject: () => ({
      _id: snapshot.id,
      name: snapshot.name,
      type: snapshot.type,
      system: structuredClone(snapshot.system ?? {}),
      effects: cachedEffects.map(e => e.toObject()),
      items: [],
      flags: { spycraft2: {} }
    }),
    confirmCheckOutcome: async (message, opts) => {
      const updated = await rpc("actor.confirmCheckOutcome", {
        actorUuid: snapshot.uuid,
        messageId: message.id,
        opts
      });
      if (updated?.busy) {
        if (opts?.throwBusy) throw new ResourceBusyError(updated.message);
        if (updated.message) refuseStep(updated.message);
        return null;
      }
      if (updated?.refused) {
        if (updated.message) refuseStep(updated.message);
        return null;
      }
      if (updated?.flags?.spycraft2) {
        message.flags = { spycraft2: structuredClone(updated.flags.spycraft2) };
        cachedMessages.set(message.id, message);
      }
      return updated?.flags?.spycraft2 ?? null;
    },
    deleteEmbeddedDocuments: async (embeddedName, ids) => {
      if (embeddedName === "ActiveEffect" && Array.isArray(ids) && ids.includes("eff-flat-footed")) {
        const res = await rpc("actor.toggleStatusEffect", {
          actorUuid: snapshot.uuid,
          statusId: "flat-footed",
          active: false
        });
        statuses.clear();
        for (const s of res.statuses ?? []) statuses.add(s);
        rebuildEffects();
      }
      return [];
    },
    toggleStatusEffect: async (statusId, { active } = {}) => {
      const res = await rpc("actor.toggleStatusEffect", {
        actorUuid: snapshot.uuid,
        statusId,
        active
      });
      statuses.clear();
      for (const s of res.statuses ?? []) statuses.add(s);
      rebuildEffects();
    }
  };
  return actor;
}

async function syncState() {
  const snap = await rpc("sync");
  currentNow = snap.now;
  cachedSetting = structuredClone(snap.setting);
  cachedUsers = structuredClone(snap.users);
  cachedMessages = new Map();
  for (const [id, m] of Object.entries(snap.messages)) {
    cachedMessages.set(id, makeMessageProxy(id, m));
  }
  cachedActors = new Map();
  for (const [uuid, a] of Object.entries(snap.actors)) {
    cachedActors.set(uuid, makeActorProxy(a));
  }
}

let randCounter = 0;
globalThis.foundry = {
  utils: {
    escapeHTML,
    randomID: () => `${workerData.userId}-t${threadId}-rand-${++randCounter}`
  }
};
globalThis.ui = {
  notifications: {
    warn: msg => warnings.push(String(msg)),
    info: msg => infos.push(String(msg)),
    error: msg => warnings.push(String(msg))
  }
};
globalThis.CONFIG = { queries: {} };
globalThis.ChatMessage = {
  create: async data => rpc("chatMessage.create", { data })
};
globalThis.fromUuid = async uuid => cachedActors.get(uuid) ?? null;
globalThis.fromUuidSync = uuid => cachedActors.get(uuid) ?? null;

function buildUsersCollection() {
  return Object.assign([...cachedUsers], {
    get activeGM() {
      return cachedUsers.find(u => u.isGM && u.active !== false) ?? null;
    },
    get: id => cachedUsers.find(u => u.id === id) ?? null
  });
}

globalThis.game = {
  user: { id: workerData.userId, isGM: true, active: true },
  get users() {
    return buildUsersCollection();
  },
  get actors() {
    return cachedActors;
  },
  get messages() {
    return cachedMessages;
  },
  combat: null,
  settings: {
    settings: new Map([["spycraft2.operationJournal", {}]]),
    get: (_ns, key) => {
      if (key === "operationJournal") return structuredClone(cachedSetting);
      return undefined;
    },
    set: async (_ns, key, value) => {
      if (key === "operationJournal") {
        const res = await rpc("setting.set", { value });
        cachedSetting = structuredClone(res.setting);
      }
    }
  }
};

// Always refresh setting before reads inside journal operations via spycraft2.journalLock hook.
globalThis.game.spycraft2 = {
  journalLock: async fn => {
    await syncState();
    return fn();
  }
};

const { settleAttackResolution, reconcileSettledAttackEntry } =
  await import("../../module/apps/damage-application.mjs");
const { refuseStep } = await import("../../module/error-notices.mjs");
const { ResourceBusyError } = await import("../../module/services/transactions.mjs");
const { rollPipeline } = await import("../../module/rules/roll-pipeline.mjs");
const { reportIncomingDefense } = await import("../../module/apps/target-response.mjs");
const { registerRelay } = await import("../../module/apps/gc-relay.mjs");
const { getOperationJournal } = await import("../../module/services/operation-journal.mjs");

registerRelay("markCard", {
  async run({ messageId, key, value }) {
    const msg = cachedMessages.get(messageId);
    if (!msg) throw new Error(`Missing card ${messageId}`);
    await msg.update({ [`flags.spycraft2.${key}`]: value });
    return true;
  }
});

parentPort.on("message", async msg => {
  if (msg?.type !== "cmd") return;
  try {
    await syncState();
    if (msg.cmd === "settleAttackResolution") {
      const { messageId, attackerUuid, targetUuid, resolution, options = {}, messageFlagsOverride = null } = msg.args;
      const liveMessage = cachedMessages.get(messageId);
      const message = messageFlagsOverride
        ? makeMessageProxy(messageId, { ...liveMessage, flags: { spycraft2: structuredClone(messageFlagsOverride) } })
        : liveMessage;
      const attacker = cachedActors.get(attackerUuid);
      const target = cachedActors.get(targetUuid);
      warnings.length = 0;
      infos.length = 0;
      const result = await settleAttackResolution(message, attacker, target, resolution, options);
      parentPort.postMessage({
        type: "cmd-res",
        id: msg.id,
        result,
        warnings: [...warnings],
        infos: [...infos],
        instanceId: getOperationJournal()._instanceId
      });
      return;
    }
    if (msg.cmd === "cardControls") {
      const { messageId } = msg.args;
      const message = cachedMessages.get(messageId);
      const check = message?.flags?.spycraft2;
      const actor = check?.actorUuid ? cachedActors.get(check.actorUuid) : null;
      const controls =
        rollPipeline.chatControls({ checkKind: check?.checkKind, message, check, actor, user: globalThis.game.user }) ??
        [];
      parentPort.postMessage({
        type: "cmd-res",
        id: msg.id,
        result: controls.map(c => ({
          label: c.label,
          emphasis: c.emphasis ?? null,
          placement: c.placement ?? null,
          key: c.key ?? null,
          disabled: c.disabled ?? null
        }))
      });
      return;
    }
    if (msg.cmd === "runCardControl") {
      const { messageId, label } = msg.args;
      const message = cachedMessages.get(messageId);
      const check = message?.flags?.spycraft2;
      const actor = check?.actorUuid ? cachedActors.get(check.actorUuid) : null;
      const controls =
        rollPipeline.chatControls({ checkKind: check?.checkKind, message, check, actor, user: globalThis.game.user }) ??
        [];
      const ctrl = controls.find(c => c.label === label);
      if (!ctrl || typeof ctrl.run !== "function") throw new Error(`Control "${label}" not found`);
      warnings.length = 0;
      infos.length = 0;
      const result = await ctrl.run();
      parentPort.postMessage({
        type: "cmd-res",
        id: msg.id,
        result,
        warnings: [...warnings],
        infos: [...infos]
      });
      return;
    }
    if (msg.cmd === "renderCardControl") {
      const { messageId, label } = msg.args;
      const message = cachedMessages.get(messageId);
      const check = message?.flags?.spycraft2;
      const actor = check?.actorUuid ? cachedActors.get(check.actorUuid) : null;
      const controls =
        rollPipeline.chatControls({ checkKind: check?.checkKind, message, check, actor, user: globalThis.game.user }) ??
        [];
      const ctrl = controls.find(c => c.label === label);
      if (!ctrl || typeof ctrl.run !== "function") {
        parentPort.postMessage({ type: "cmd-res", id: msg.id, result: null });
        return;
      }
      const handleId = `ctrl-${nextRenderedId++}`;
      renderedControls.set(handleId, ctrl);
      parentPort.postMessage({
        type: "cmd-res",
        id: msg.id,
        result: { handleId, label: ctrl.label, emphasis: ctrl.emphasis ?? null }
      });
      return;
    }
    if (msg.cmd === "invokeRenderedControl") {
      const { handleId } = msg.args;
      const ctrl = renderedControls.get(handleId);
      if (!ctrl || typeof ctrl.run !== "function") throw new Error(`Rendered control ${handleId} not found`);
      warnings.length = 0;
      infos.length = 0;
      const result = await ctrl.run();
      parentPort.postMessage({
        type: "cmd-res",
        id: msg.id,
        result,
        warnings: [...warnings],
        infos: [...infos]
      });
      return;
    }
    if (msg.cmd === "reconcileSettledAttackEntry") {
      const { messageId } = msg.args;
      const message = cachedMessages.get(messageId);
      const result =
        typeof reconcileSettledAttackEntry === "function" ? await reconcileSettledAttackEntry(message) : false;
      parentPort.postMessage({
        type: "cmd-res",
        id: msg.id,
        result
      });
      return;
    }
    if (msg.cmd === "reportIncomingDefense") {
      const { messageId, targetUuid, plan } = msg.args;
      const message = cachedMessages.get(messageId);
      const target = cachedActors.get(targetUuid);
      warnings.length = 0;
      infos.length = 0;
      const result = await reportIncomingDefense(message, target, plan);
      parentPort.postMessage({
        type: "cmd-res",
        id: msg.id,
        result,
        warnings: [...warnings],
        infos: [...infos]
      });
      return;
    }
    if (msg.cmd === "instanceId") {
      parentPort.postMessage({
        type: "cmd-res",
        id: msg.id,
        result: getOperationJournal()._instanceId
      });
      return;
    }
    throw new Error(`Unknown worker cmd: ${msg.cmd}`);
  } catch (error) {
    parentPort.postMessage({
      type: "cmd-res",
      id: msg.id,
      error: error?.message ?? String(error)
    });
  }
});

parentPort.postMessage({ type: "ready" });
