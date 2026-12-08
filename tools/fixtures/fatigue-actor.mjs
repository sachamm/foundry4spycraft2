import { readFileSync } from "node:fs";
import { isolatedClassAbilityCalculation as computeAgent } from "../lib/class-ability-fixture.mjs";
import { SPYCRAFT as cfg } from "../../module/config.mjs";
let sequence = 0;
globalThis.Actor = class {};
globalThis.CONFIG = {
  SPYCRAFT: cfg,
  statusEffects: [
    { id: "drunk", name: "Drunk" },
    { id: "fatigued", name: "Fatigued" },
    { id: "exhausted", name: "Exhausted" }
  ]
};
globalThis.game = {
  user: { isGM: true },
  time: { worldTime: 0 },
  settings: { get: () => ({}) },
  i18n: { localize: s => s }
};
globalThis.foundry = {
  utils: { deepClone: structuredClone, randomID: () => String(++sequence) },
  applications: { api: { DialogV2: { input: async () => null } } }
};
globalThis.ui = { notifications: { warn: () => null } };
const { SpycraftActor } = await import("../../module/documents/actor.mjs");
await import("../../module/apps/actor-prompts/index.mjs");
const def = JSON.parse(readFileSync(new URL("../../src/data/classes.json", import.meta.url))).find(
    c => c.key === "soldier"
  ),
  item = {
    id: "soldier",
    name: def.name,
    type: "class",
    system: { ...def, identifier: "soldier", vitalityDie: def.vitality }
  };
export function makeFatigueActor(initial = []) {
  const a = new SpycraftActor();
  a.type = "agent";
  a.uuid = "Actor.fatigue";
  a.isOwner = true;
  a.items = [structuredClone(item)];
  a.raw = {
    worldTime: 0,
    abilities: Object.fromEntries(
      ["str", "dex", "con", "int", "wis", "cha"].map(k => [k, { base: k === "dex" ? 13 : 12 }])
    ),
    progression: [{ classId: "soldier", vitality: 6, skills: {} }],
    fatigueApplications: [],
    mentalLeapFatigueEvents: [],
    actionDice: { value: 0 },
    vitality: { value: 4 },
    wounds: { value: 4 }
  };
  a.foreign = [];
  a.fail = null;
  a.postHook = null;
  const effect = data => ({
      ...structuredClone(data),
      id: data._id,
      statuses: new Set(data.statuses),
      active: !data.disabled,
      changes: data.changes ?? [],
      toObject() {
        return { ...structuredClone(data), statuses: [...this.statuses] };
      }
    }),
    collection = rows => {
      rows.get = id => rows.find(e => e.id === id);
      return rows;
    };
  a.effects = collection(initial.map(effect));
  Object.defineProperty(a, "appliedEffects", { get: () => [...a.effects, ...a.foreign].filter(e => e.active) });
  a.derive = () => {
    a.statuses = new Set(a.appliedEffects.flatMap(e => [...e.statuses]));
    a.system = computeAgent(
      {
        ...structuredClone(a.raw),
        worldTime: game.time.worldTime,
        conditionContext: {
          drunk: a.statuses.has("drunk"),
          fatigued: a.statuses.has("fatigued"),
          exhausted: a.statuses.has("exhausted")
        }
      },
      a.items,
      cfg
    );
  };
  a.createEmbeddedDocuments = async (type, rows) => {
    if (["restore", "restRestore"].includes(a.fail) && rows.some(r => r._id === "fatigue-source"))
      throw Error("restore failed");
    const made = rows.map(r => effect({ ...r, _id: r._id ?? "new" + ++sequence }));
    a.effects.push(...made);
    a.derive();
    return made;
  };
  a.deleteEmbeddedDocuments = async (type, ids) => {
    a.effects = collection(a.effects.filter(e => !ids.includes(e.id)));
    a.derive();
    return ids;
  };
  a.updateEmbeddedDocuments = async (type, rows) => {
    for (const r of rows) a.effects.get(r._id).statuses = new Set(r.statuses);
    a.derive();
    return rows;
  };
  a.update = async patch => {
    const next = patch["system.fatigueApplications"],
      rest = patch["system.fatigueRest"] ?? patch["system.drunkSleep"];
    if (["historyBefore", "restore"].includes(a.fail) && next?.length && !next[0].needsReview) {
      if (a.fail === "historyBefore") a.fail = null;
      throw Error("history failed");
    }
    if (["restBefore", "restRestore"].includes(a.fail) && rest?.completedAt != null && !rest.needsReview) {
      if (a.fail === "restBefore") a.fail = null;
      throw Error("rest history failed");
    }
    for (const k of ["fatigueApplications", "mentalLeapFatigueEvents", "fatigueRest", "drunkSleep", "drunkRepositions"])
      if (Object.hasOwn(patch, "system." + k))
        a.raw[k] =
          ["fatigueRest", "drunkSleep"].includes(k) && patch["system." + k] !== null
            ? { ...a.raw[k], ...structuredClone(patch["system." + k]) }
            : structuredClone(patch["system." + k]);
    a.derive();
    await a.postHook?.();
    if (a.fail === "restAfter" && rest?.completedAt != null) {
      a.fail = null;
      throw Error("rest history committed then failed");
    }
    if (a.fail === "historyAfter" && next?.length) {
      a.fail = null;
      throw Error("history committed then failed");
    }
    return a;
  };
  a.derive();
  return a;
}
