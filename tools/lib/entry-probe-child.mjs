/**
 * Runs in a process of its own, started by probeEntry in entry-probe.mjs. Loads the entry file named by the first
 * argument with stand-ins for Foundry's globals and prints, as one line of JSON, the hooks it registers while loading
 * and what the optional mode ("gm" or "gm-relay") exercised.
 */
const calls = [];
const registeredSheets = [];
let agentSheetClass = null;
let initCallback = null;
const readyCallbacks = [];
const stand = (name, seed = {}) => {
  const fn = function () {};
  Object.assign(fn, seed);
  return new Proxy(fn, {
    get: (target, key) => {
      if (key === "then") return undefined;
      if (key === "prototype") return target.prototype;
      if (key === Symbol.toPrimitive) return () => name;
      if (key === Symbol.iterator) return function* () {};
      if (key === "registerSheet")
        return (_a, b, c) => {
          const cls = typeof b === "function" ? b : c;
          const sheetName = cls?.name ?? "";
          registeredSheets.push(sheetName);
          if (sheetName === "SpycraftAgentSheet") agentSheetClass = cls;
        };
      if (Object.hasOwn(target, key)) return target[key];
      const child = stand(name + "." + String(key));
      target[key] = child;
      return child;
    },
    set: (target, key, value) => {
      target[key] = value;
      return true;
    },
    apply: () => stand(name),
    construct: () => ({})
  });
};
globalThis.Hooks = {
  on: name => calls.push("on:" + name),
  once: (name, fn) => {
    calls.push("once:" + name);
    if (name === "init") initCallback = fn;
    if (name === "ready") readyCallbacks.push(fn);
  },
  callAll: () => {}
};
for (const name of [
  "foundry",
  "CONFIG",
  "CONST",
  "game",
  "ui",
  "Roll",
  "Actor",
  "Item",
  "ChatMessage",
  "Combat",
  "Combatant",
  "ActiveEffect",
  "document",
  "window",
  "Handlebars"
])
  globalThis[name] = stand(name);
globalThis.CONFIG.statusEffects = [];
globalThis.CONFIG.specialStatusEffects = {};
globalThis.CONFIG.TextEditor = { enrichers: [] };
globalThis.game.user = { id: "gm1", isGM: process.argv[3] === "gm" || process.argv[3] === "gm-relay" };
globalThis.game.users = { activeGM: { isSelf: false } };
globalThis.game.settings = { register: () => {}, get: (_ns, key) => (key === "mission" ? { antagonists: [] } : {}) };
globalThis.game.actors = [];
globalThis.game.combats = [];
await import(process.argv[2]);
if (initCallback) initCallback();
const mission = globalThis.game.spycraft2?.gc?.mission;
const sampleActor = { uuid: "Actor.npc1", name: "Guard", isToken: false };
const syncMissionApi = {
  placedName: mission?.placedName?.(sampleActor),
  actorKeysUuid: mission?.actorKeys?.(sampleActor)?.uuid,
  antagonistRowFor: mission?.antagonistRowFor?.(sampleActor),
  antagonistRecorded: mission?.antagonistRecorded?.(sampleActor)
};
const classNames = {
  SpycraftActor: globalThis.CONFIG.Actor?.documentClass?.name ?? "",
  SpycraftItem: globalThis.CONFIG.Item?.documentClass?.name ?? "",
  SpycraftBrowser: globalThis.game.spycraft2?.SpycraftBrowser?.name ?? ""
};
let gmChunkLoaded = false;
let missionsConsoleName = "";
let lazyUiLoaded = false;
if (process.argv[3] === "gm") {
  for (const fn of readyCallbacks) await fn();
  missionsConsoleName = globalThis.CONFIG.ui?.gc?.name ?? "";
  gmChunkLoaded = missionsConsoleName === "MissionsConsole";
  // Exercise the bundled lazy-ui chunk through a deferred sheet action.
  const openGlossary = agentSheetClass?.DEFAULT_OPTIONS?.actions?.openGlossary;
  if (typeof openGlossary === "function") {
    await openGlossary();
    lazyUiLoaded = true;
  }
}
let feintRelayError = "";
if (process.argv[3] === "gm-relay") {
  globalThis.game.users = { get: id => (id === "p1" ? { id: "p1", isGM: false } : null), activeGM: { isSelf: true } };
  const query = globalThis.CONFIG.queries["spycraft2.relay"];
  const res = await query({ action: "settleFeint", data: {}, userId: "p1" }, { user: { id: "p1" } });
  feintRelayError = String(res?.error ?? "");
}
console.log(
  JSON.stringify({
    calls,
    registeredSheets,
    syncMissionApi,
    classNames,
    gmChunkLoaded,
    missionsConsoleName,
    lazyUiLoaded,
    feintRelayError
  })
);
process.exit(0);
