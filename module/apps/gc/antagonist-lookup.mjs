/**
 * Lightweight antagonist-row lookup and lazy write bridge shared by combat and mission code.
 * Keeps `combat.mjs` free of heavy GM mission tables and write pipelines on startup.
 */
import { getMission } from "./state.mjs";

/** The name an NPC goes by on the map: its token's for a placed copy, else the actor's. */
export const placedName = actor => actor?.token?.name || actor?.name || "";

/** The key an NPC's type is listed under: an unlinked token's base actor, so its copies count once (p.398). */
export const typeKeyOf = actor => (actor.isToken ? (actor.token?.baseActor?.uuid ?? actor.uuid) : actor.uuid);

// A world copy imported from a compendium matches a row recorded from that compendium entry, and the other way round.
export const sourceOf = actor => actor?._stats?.compendiumSource ?? actor?.baseActor?._stats?.compendiumSource ?? null;

const rowOf = actor => entry => {
  const source = sourceOf(actor);
  return (
    entry.typeKey === actor.uuid ||
    entry.uuid === actor.uuid ||
    entry.typeKey === typeKeyOf(actor) ||
    (!!source && (entry.typeKey === source || entry.uuid === source))
  );
};

/** What an NPC's antagonist row is matched by, sent to the lead GC with a write (today-writes-core.mjs `rowFor`). */
export const actorKeys = actor => ({ uuid: actor.uuid, typeKey: typeKeyOf(actor), source: sourceOf(actor) });

/** This NPC's antagonist row on the mission's XP record, or null. */
export const antagonistRowFor = actor => (actor ? (getMission().antagonists.find(rowOf(actor)) ?? null) : null);

/** Whether the mission's XP record already lists this NPC's type. */
export const antagonistRecorded = actor => !!actor && getMission().antagonists.some(rowOf(actor));

let writers = null;
let writerLoader = null;

/** Called by `mission.mjs` when loaded so direct imports in tests work without a bootstrap loader. */
export function registerMissionAntagonistWriters(impl) {
  writers = impl;
}

/** Called by `spycraft2.mjs` so combat hooks load GM mission writers lazily on first write. */
export function setMissionWriterLoader(loader) {
  writerLoader = loader;
}

async function getWriters() {
  if (writers) return writers;
  if (writerLoader && globalThis.game?.user?.isGM) {
    writers = await writerLoader();
    return writers;
  }
  return null;
}

export async function markAntagonistsFacedAsync(actors) {
  const impl = await getWriters();
  return impl ? impl.markAntagonistsFaced(actors) : 0;
}

export async function recordAntagonistAsync(actor, options) {
  const impl = await getWriters();
  return impl ? impl.recordAntagonist(actor, options) : null;
}
