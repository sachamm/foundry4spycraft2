/**
 * Track A Data Models Suite: benchmarks real Foundry common/ schema clean+validate
 * (when FOUNDRY_APP_PATH is set) and AgentData / NpcData / SpycraftActor prepareData.
 */
import { join } from "node:path";
import { pathToFileURL } from "node:url";

function makeActorHost(rawActor, CollectionCtor, { itemsKeyed = true, withCombat = null } = {}) {
  const items = itemsKeyed
    ? new CollectionCtor(rawActor.items.map(it => [it.id, structuredClone(it)]))
    : structuredClone(rawActor.items);
  const actor = {
    id: rawActor.id,
    _id: rawActor.id,
    uuid: rawActor.uuid,
    name: rawActor.name,
    type: rawActor.type,
    img: rawActor.img,
    items,
    flags: structuredClone(rawActor.flags ?? {}),
    statuses: new Set(rawActor.statuses ?? []),
    effects: new CollectionCtor(),
    isOwner: true,
    hasPlayerOwner: rawActor.type === "agent",
    isToken: false,
    _source: { system: structuredClone(rawActor.system) }
  };
  if (withCombat !== null) actor.participatingCombat = withCombat;
  return actor;
}

export async function getDataModelCases({ fixtures, targetRoot, shim }) {
  const models = await import(pathToFileURL(join(targetRoot, "module", "data", "_module.mjs")).href);
  const { SpycraftActor } = await import(pathToFileURL(join(targetRoot, "module", "documents", "actor.mjs")).href);

  const CollectionCtor = shim.FoundryCollection;
  const l20 = fixtures["agent-l20-stress"];
  const npc = fixtures["npc-special-stress"];
  const combat12 = fixtures["combat-12"];

  // Wire game.actors and game.combats for prepareDerivedData combat/teammate scans.
  const prepareWorld = () => {
    globalThis.game.actors.clear();
    for (const raw of fixtures["combat-actors"]) {
      const host = makeActorHost(raw, CollectionCtor);
      host.system = structuredClone(raw.system);
      globalThis.game.actors.set(host.id, host);
    }
    const turns = combat12.combatants.map(c => ({
      id: c.id,
      actor: globalThis.game.actors.get(c.actorId) ?? { uuid: c.actorUuid },
      initiative: c.initiative,
      flags: structuredClone(c.flags ?? {})
    }));
    const combat = {
      id: combat12.id,
      uuid: `Combat.${combat12.id}`,
      round: combat12.round,
      turn: combat12.turn,
      started: combat12.started,
      turns,
      combatants: new CollectionCtor(turns.map(t => [t.id, t])),
      combatant: turns[combat12.turn]
    };
    globalThis.game.combats.clear();
    globalThis.game.combats.set(combat.id, combat);
    globalThis.game.combat = combat;
    return combat;
  };

  const cases = [
    {
      id: "data-models/agent-prepare-derived",
      suite: "data-models",
      regime: "warm",
      prepareOnce() {
        this.combat = prepareWorld();
      },
      preparePool(count) {
        return Array.from({ length: count }, () => {
          const parent = makeActorHost(l20, CollectionCtor, { withCombat: this.combat });
          const sys = Object.assign(new models.actor.agent(), structuredClone(l20.system), { parent });
          return sys;
        });
      },
      run(sys) {
        sys.prepareDerivedData();
        return sys;
      },
      fingerprint: sys => ((sys.level ?? 0) * 1009 + (sys.defense?.total ?? 0) * 31 + (sys.bab ?? 0)) | 0,
      checksum: sys => JSON.stringify({ level: sys.level, defense: sys.defense?.total, bab: sys.bab })
    },
    {
      id: "data-models/npc-prepare-derived",
      suite: "data-models",
      regime: "warm",
      prepareOnce() {
        this.combat = prepareWorld();
      },
      preparePool(count) {
        return Array.from({ length: count }, () => {
          const parent = makeActorHost(npc, CollectionCtor, { withCombat: this.combat });
          const sys = Object.assign(new models.actor.npc(), structuredClone(npc.system), { parent });
          return sys;
        });
      },
      run(sys) {
        sys.prepareDerivedData();
        return sys;
      },
      fingerprint: sys =>
        ((sys.effectiveThreatLevel ?? 0) * 1009 + (sys.defense?.total ?? 0) * 31 + (sys.bab ?? 0)) | 0,
      checksum: sys =>
        JSON.stringify({
          tl: sys.effectiveThreatLevel,
          defense: sys.defense?.total,
          bab: sys.bab,
          xp: sys.npcBuild?.xp ?? null
        })
    },
    {
      id: "data-models/actor-prepare-data",
      suite: "data-models",
      regime: "warm",
      prepareOnce() {
        this.combat = prepareWorld();
      },
      preparePool(count) {
        return Array.from({ length: count }, () => {
          const host = makeActorHost(l20, CollectionCtor);
          const actor = Object.assign(new SpycraftActor(), host);
          actor.system = Object.assign(new models.actor.agent(), structuredClone(l20.system), { parent: actor });
          return actor;
        });
      },
      run(actor) {
        actor.prepareData();
        return actor;
      },
      fingerprint: actor =>
        ((actor.system.level ?? 0) * 1009 + (actor.system.defense?.total ?? 0) * 31 + (actor.system.bab ?? 0)) | 0,
      checksum: actor =>
        JSON.stringify({ level: actor.system.level, defense: actor.system.defense?.total, bab: actor.system.bab })
    }
  ];

  if (shim?.foundryMode === "real") {
    for (const kind of ["Actor", "Item", "ActiveEffect", "Folder", "Token", "RollTable", "TableResult"]) {
      globalThis.CONFIG[kind] = {
        documentClass: globalThis.foundry.documents[`Base${kind}`],
        dataModels: models[kind.toLowerCase()] ?? {}
      };
    }
    globalThis.game.system.documentTypes = {
      Actor: Object.keys(models.actor),
      Item: Object.keys(models.item)
    };
    globalThis.game.model = {
      Actor: Object.fromEntries(Object.keys(models.actor).map(t => [t, {}])),
      Item: Object.fromEntries(Object.keys(models.item).map(t => [t, {}]))
    };

    const sampleDocs = [l20, npc, ...fixtures["pack-sample-agents"].slice(0, 4)];
    cases.push({
      id: "data-models/schema-clean-validate",
      suite: "data-models",
      regime: "warm",
      preparePool(count) {
        return Array.from({ length: count }, () => structuredClone(sampleDocs));
      },
      run(docs) {
        let validCount = 0;
        for (const doc of docs) {
          const actorSchema = models.actor[doc.type].schema;
          const cleaned = actorSchema.clean(doc.system, {});
          if (!actorSchema.validate(cleaned, {})) validCount += 1;
          for (const item of doc.items) {
            const itemSchema = models.item[item.type].schema;
            const cItem = itemSchema.clean(item.system, {});
            if (!itemSchema.validate(cItem, {})) validCount += 1;
          }
        }
        return validCount;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n)
    });

    cases.push({
      id: "data-models/base-actor-construct",
      suite: "data-models",
      regime: "warm",
      preparePool(count) {
        return Array.from({ length: count }, () => ({
          agent: { ...structuredClone(l20), items: structuredClone(l20.items) },
          npc: { ...structuredClone(npc), items: structuredClone(npc.items) }
        }));
      },
      run(pair) {
        const a = new globalThis.foundry.documents.BaseActor(pair.agent);
        const n = new globalThis.foundry.documents.BaseActor(pair.npc);
        return a.items.size + n.items.size;
      },
      fingerprint: n => n | 0,
      checksum: n => String(n)
    });
  }

  return cases;
}
