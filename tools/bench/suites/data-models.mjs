/** Track A Data Models Suite: schema clean+validate and AgentData/NpcData/SpycraftActor prepareData. */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function makeActorHost(raw, CollectionCtor, combat) {
  return {
    id: raw.id,
    _id: raw.id,
    uuid: raw.uuid,
    name: raw.name,
    type: raw.type,
    img: raw.img,
    items: new CollectionCtor(raw.items.map(it => [it.id, structuredClone(it)])),
    flags: structuredClone(raw.flags ?? {}),
    statuses: new Set(raw.statuses ?? []),
    effects: new CollectionCtor(),
    isOwner: true,
    hasPlayerOwner: raw.type === "agent",
    isToken: false,
    _source: { system: structuredClone(raw.system) },
    participatingCombat: combat
  };
}

export async function getDataModelCases({ fixtures, targetRoot, shim }) {
  const models = await import(pathToFileURL(join(targetRoot, "module", "data", "_module.mjs")).href);
  const { SpycraftActor } = await import(pathToFileURL(join(targetRoot, "module", "documents", "actor.mjs")).href);
  const [CollectionCtor, l20, npc] = [
    shim.FoundryCollection,
    fixtures["agent-l20-stress"],
    fixtures["npc-special-stress"]
  ];
  const prepWorld = () => shim.seedCombatWorld(fixtures, { CollectionCtor, prepareActors: false }).combat;

  const derivedCase = (id, raw, type, fingerprint, checksum) => ({
    id,
    suite: "data-models",
    regime: "warm",
    prepareOnce() {
      this.combat = prepWorld();
    },
    preparePool(count) {
      return Array.from({ length: count }, () =>
        Object.assign(new models.actor[type](), structuredClone(raw.system), {
          parent: makeActorHost(raw, CollectionCtor, this.combat)
        })
      );
    },
    run(sys) {
      sys.prepareDerivedData();
      return sys;
    },
    fingerprint,
    checksum
  });

  const cases = [
    derivedCase(
      "data-models/agent-prepare-derived",
      l20,
      "agent",
      s => ((s.level ?? 0) * 1009 + (s.defense?.total ?? 0) * 31 + (s.bab ?? 0)) | 0,
      s => JSON.stringify({ level: s.level, defense: s.defense?.total, bab: s.bab })
    ),
    derivedCase(
      "data-models/npc-prepare-derived",
      npc,
      "npc",
      s => ((s.effectiveThreatLevel ?? 0) * 1009 + (s.defense?.total ?? 0) * 31 + (s.bab ?? 0)) | 0,
      s =>
        JSON.stringify({
          tl: s.effectiveThreatLevel,
          defense: s.defense?.total,
          bab: s.bab,
          xp: s.npcBuild?.xp ?? null
        })
    ),
    {
      id: "data-models/actor-prepare-data",
      suite: "data-models",
      regime: "warm",
      prepareOnce() {
        this.combat = prepWorld();
      },
      preparePool: count =>
        Array.from({ length: count }, () =>
          shim.hydrateActor(l20, { ActorCtor: SpycraftActor, models, CollectionCtor })
        ),
      run(actor) {
        actor.prepareData();
        return actor;
      },
      fingerprint: a => ((a.system.level ?? 0) * 1009 + (a.system.defense?.total ?? 0) * 31 + (a.system.bab ?? 0)) | 0,
      checksum: a => JSON.stringify({ level: a.system.level, defense: a.system.defense?.total, bab: a.system.bab })
    }
  ];

  if (shim?.foundryMode === "real") {
    for (const kind of ["Actor", "Item", "ActiveEffect", "Folder", "Token", "RollTable", "TableResult"]) {
      globalThis.CONFIG[kind] = {
        documentClass: globalThis.foundry.documents[`Base${kind}`],
        dataModels: models[kind.toLowerCase()] ?? {}
      };
    }
    const [aTypes, iTypes] = [Object.keys(models.actor), Object.keys(models.item)];
    globalThis.game.system.documentTypes = { Actor: aTypes, Item: iTypes };
    globalThis.game.model = {
      Actor: Object.fromEntries(aTypes.map(t => [t, {}])),
      Item: Object.fromEntries(iTypes.map(t => [t, {}]))
    };

    const sampleDocs = [l20, npc, ...fixtures["pack-sample-agents"].slice(0, 4)];
    cases.push(
      {
        id: "data-models/schema-clean-validate",
        suite: "data-models",
        regime: "warm",
        preparePool: count => Array.from({ length: count }, () => structuredClone(sampleDocs)),
        run(docs) {
          let valid = 0;
          for (const doc of docs) {
            const as = models.actor[doc.type].schema;
            if (!as.validate(as.clean(doc.system, {}), {})) valid += 1;
            for (const item of doc.items) {
              const is = models.item[item.type].schema;
              if (!is.validate(is.clean(item.system, {}), {})) valid += 1;
            }
          }
          return valid;
        },
        fingerprint: n => n | 0,
        checksum: String
      },
      {
        id: "data-models/base-actor-construct",
        suite: "data-models",
        regime: "warm",
        preparePool: count =>
          Array.from({ length: count }, () => ({
            agent: { ...structuredClone(l20), items: structuredClone(l20.items) },
            npc: { ...structuredClone(npc), items: structuredClone(npc.items) }
          })),
        run: pair =>
          new globalThis.foundry.documents.BaseActor(pair.agent).items.size +
          new globalThis.foundry.documents.BaseActor(pair.npc).items.size,
        fingerprint: n => n | 0,
        checksum: String
      }
    );
  }

  return cases;
}
