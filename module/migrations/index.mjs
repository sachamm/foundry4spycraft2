import { setWorldMigrating } from "./state.mjs";
export { worldMigrating } from "./state.mjs";
import { HOLDS_LOCK_QUERY } from "../services/transactions.mjs";
import { isResourceLock, RESOURCE_LOCK_ID } from "../rules/resource-locks.mjs";
import { paymentIdValid } from "../rules/action-die-payments.mjs";
import { countNoun, loc } from "../i18n.mjs";
import { FEAT_REMINDERS } from "../rules/tables.mjs";
import { companionRetargets, deltaIsEmpty, isPersonalCharacter } from "../rules/token-delta.mjs";
import { GEAR_YEARS, PERIOD_ITEMS } from "../data/gear-year-index.mjs";
import { EARLIER_WEAPON_YEARS } from "../data/earlier-weapon-years.mjs";
import { RULE_NAMES } from "../data/rule-name-index.mjs";
import { rescueTokenCharacters } from "../apps/token-links.mjs";
import { createOnce, migrationClaim } from "./exclusive.mjs";
/**
 * World data migrations.
 *
 * The world remembers the schema version its data was last brought to (setting `spycraft2.schemaVersion`).
 * When the system's SCHEMA_VERSION is higher, the active GM's client runs every migration in between, once.
 * Two GC clients can both be lead for a moment, so a world step that creates documents gives them ids every client
 * works out the same, and a run claims the world first (module/migrations/exclusive.mjs, #636).
 *
 * To change stored data: raise SCHEMA_VERSION and append an entry to MIGRATIONS.
 *
 *   {
 *     version: 2,
 *     label: "Short description shown to the GC",
 *     actor(source) { … },            // return an update for this actor's source data, or nothing
 *     item(source, parentSource) { … } // the same for an item; parentSource is the owning actor's data, if any
 *   }
 *
 * A migration reads plain source data (document.toObject()) and returns a flat or nested update object. It must be
 * safe to run on data that already has the new shape, because a failed run is retried on the next start.
 *
 * Schema version each release writes, so a world from any of them is brought forward by the migrations above it:
 * 0.4.0 → 1, 0.5.x → 2, 0.6.0 → 3, 0.7.0 → 5, 0.8.0 → 7, 0.8.7 → 7, 0.8.8 through 0.10.0 → 8, 0.11.0 → 10. Builds after 0.11.0 write 11. Add the new release here when SCHEMA_VERSION changes
 * (tools/test-migrations.mjs checks the list).
 */

/** The data schema version this build of the system writes. */
import { SCHEMA_VERSION } from "./version.mjs";
export { SCHEMA_VERSION };

/** The schema version each published release wrote (see above). */
export const RELEASE_SCHEMAS = Object.freeze({
  "0.4.0": 1,
  "0.5.0": 2,
  "0.5.2": 2,
  "0.6.0": 3,
  "0.7.0": 5,
  "0.8.0": 7,
  "0.8.7": 7,
  "0.8.8": 8,
  "0.9.0": 8,
  "0.10.0": 8,
  "0.11.0": 10
});

/**
 * Version 2: feats gained `system.reminder`. A feat already on a character or in the world takes the reminder its
 * compendium entry has, unless it has been given one of its own.
 */
export function featReminderUpdate(source, reminders = FEAT_REMINDERS) {
  if (source?.type !== "feat") return null;
  const known = Object.hasOwn(reminders, source.name) ? reminders[source.name] : null;
  if (!known) return null;
  const current = source.system?.reminder;
  if (current?.rolls || current?.text) return null;
  return { "system.reminder": { rolls: known.rolls, text: known.text } };
}

/**
 * Version 3: agent tokens see. Earlier agents were created with token vision off, which left their players with a
 * black map on any scene that uses token vision.
 */
export function agentSightUpdate(source) {
  if (source?.type !== "agent" || source.prototypeToken?.sight?.enabled === true) return null;
  return { "prototypeToken.sight.enabled": true };
}

/** The same for an agent's token already placed on a scene. `actorSource` is the token's actor data. */
export function agentTokenSightUpdate(source, actorSource) {
  if (actorSource?.type !== "agent" || source?.sight?.enabled === true) return null;
  return { "sight.enabled": true };
}

/**
 * Version 4: the combat tracker skips defeated combatants. Foundry leaves this off, so a downed character still took
 * a turn every round. It is turned on once; a GC who wants it off can turn it off again in the tracker's settings.
 * @param {{settings?: {get: Function, set: Function}}} world
 */
export async function skipDefeatedByDefault(world) {
  const settings = world?.settings;
  if (!settings) return;
  const key = globalThis.Combat?.CONFIG_SETTING ?? "combatTrackerConfig";
  const current = settings.get("core", key) ?? {};
  if (current.skipDefeated === true) return;
  await settings.set("core", key, { ...current, skipDefeated: true });
}

/**
 * Version 5: an agent's token is linked to the agent, and so is an agent's companion's. Agents made before this default had unlinked tokens, so a player
 * who opened the sheet from the token changed only that token's copy and the character in the Actors list never got
 * the change. Future tokens come from the prototype token, which is linked here.
 */
export function agentLinkUpdate(source, _parentSource, { synthetic = false } = {}) {
  // An unlinked token's own copy of the agent has no prototype token to change.
  if (synthetic || !isPersonalCharacter(source) || source.prototypeToken?.actorLink === true) return null;
  return { "prototypeToken.actorLink": true };
}

/**
 * The same for an agent's token already on a scene, when the token holds no changes of its own. A token that does is
 * left for version 7 (rescueTokenCharacters in module/apps/token-links.mjs), which copies its changes to the
 * character first.
 * `actorSource` is the token's base character.
 */
export function agentTokenLinkUpdate(source, actorSource) {
  if (!isPersonalCharacter(actorSource) || source?.actorLink === true) return null;
  if (!deltaIsEmpty(source?.delta, actorSource)) return null;
  return { actorLink: true };
}

/**
 * Also version 5: a companion created from an unlinked agent token's sheet names that token's copy as its owner. Once
 * the token is linked the companion is pointed at the agent itself, so it stays on the agent's sheet.
 * @param {{actors?: Iterable, scenes?: Iterable}} world
 */
export async function retargetTokenCompanions(world) {
  const scenes = new Map([...(world?.scenes ?? [])].map(scene => [scene.id, scene]));
  const linked = (sceneId, tokenId) => scenes.get(sceneId)?.tokens?.get?.(tokenId)?.actorLink === true;
  const actors = [...(world?.actors ?? [])].filter(actor => !actor.isToken);
  for (const { actor, update } of companionRetargets(actors, linked)) await actor.update(update);
}

const DATED_TYPES = new Set(["gear", "weapon", "armor", "vehicle"]);

/** The compendium entry an item was copied from, as "pack.id", or null. */
function compendiumKey(source) {
  const uuid = source?._stats?.compendiumSource ?? source?.flags?.core?.sourceId ?? "";
  const match = /^Compendium\.([^.]+\.[^.]+)\.(?:Item\.)?([^.]+)$/.exec(uuid);
  return match ? `${match[1]}.${match[2]}` : null;
}

/**
 * Version 6: gear, weapons, armor and vehicles carry the year they came out, so the browser can hide what did not
 * exist yet in the game clock's year. An item with no year takes its compendium entry's, found by the entry it was
 * copied from or else by type and name. A year someone has typed in is kept.
 */
export function gearYearUpdate(source, _parentSource, _context, index = GEAR_YEARS) {
  if (!DATED_TYPES.has(source?.type) || source.system?.year) return null;
  const key = compendiumKey(source);
  const year = (key && index.byId[key]) || index.byName[`${source.type}|${source.name}`];
  return year ? { "system.year": year } : null;
}

/**
 * Version 8: weapons now carry the year printed in the weapon tables (pp.250–271). A weapon still holding the year
 * version 6 gave it takes the corrected one; any other year, typed in or already corrected, is kept.
 */
export function weaponYearUpdate(source, _parentSource, _context, earlier = EARLIER_WEAPON_YEARS, index = GEAR_YEARS) {
  if (source?.type !== "weapon" || !source.system?.year) return null;
  const key = compendiumKey(source),
    name = `weapon|${source.name}`;
  const was = (key && earlier.byId[key]) || earlier.byName[name];
  if (!was || source.system.year !== was) return null;
  const now = (key && index.byId[key]) || index.byName[name];
  return now && now !== was ? { "system.year": now } : null;
}

/**
 * Version 11: the rules know feats, weapons, gear and upgrades by the rule name in `flags.spycraft2.ruleName`, so a
 * renamed item keeps its effect. Compendium entries carry it; an item a world already holds takes it here, from the
 * entry it was copied from, or else from its Babele original or its own name when that is a rule name its type knows.
 * An item with a rule name already, or one made by hand under a name of its own, is left as it is.
 */
export function ruleNameUpdate(source, _parentSource, _context, index = RULE_NAMES) {
  const known = index.names[source?.type];
  if (!known || source.flags?.spycraft2?.ruleName) return null;
  const key = compendiumKey(source),
    fromEntry = key ? index.byId[key] : null,
    name =
      fromEntry ?? [source.flags?.babele?.originalName, source.name].find(n => typeof n === "string" && known.has(n));
  return name ? { "flags.spycraft2.ruleName": name } : null;
}

/**
 * Also version 6: the house items for period games are in the system's compendiums, where every world sees them.
 * A world that keeps its own copies of a gear compendium (world items imported from it) also gets copies of the new
 * entries, in the folder that holds most of its copies, unless it already has an item of that name. A copy keeps its
 * entry's id, so a second client making the same copies is refused by the server instead of making a second set.
 * @param {{items?: Iterable, createItems?: Function}} world
 */
export async function importPeriodGear(world, periodItems = PERIOD_ITEMS) {
  if (typeof world?.createItems !== "function") return;
  const items = [...(world.worldItems ?? world.items ?? [])].map(item =>
    typeof item.toObject === "function" ? item.toObject() : item
  );
  const names = new Set(items.map(item => `${item.type}|${item.name}`));
  const toCreate = [];
  for (const entry of periodItems) {
    if (names.has(`${entry.type}|${entry.name}`)) continue;
    const copies = items.filter(item => compendiumKey(item)?.startsWith(`${entry.pack}.`));
    if (!copies.length) continue;
    const folders = new Map();
    for (const copy of copies) folders.set(copy.folder ?? null, (folders.get(copy.folder ?? null) ?? 0) + 1);
    const folder = [...folders].sort((a, b) => b[1] - a[1])[0][0];
    toCreate.push({ uuid: `Compendium.${entry.pack}.Item.${entry.id}`, folder });
  }
  if (toCreate.length) await world.createItems(toCreate);
}

/** Ordered migrations. Version 1 is the first versioned schema, so the list starts at 2. */
// Already debited. Preserve the payment and its evidence without debiting it again.
export function migrateRollReceipts(source) {
  const patch = {};
  for (const [id, row] of Object.entries(source.flags?.spycraft2?.actionDiePayments ?? {})) {
    if (!paymentIdValid(id) || row?.state !== "reserved" || row.id !== id) continue;
    if (
      !["checkBoost", "criticalSuccess", "criticalFailure"].includes(row.details?.benefit) &&
      !["Check boost", "Generous receiver surcharge", "Critical activation"].includes(row.purpose)
    )
      continue;
    const prefix = "flags.spycraft2.actionDiePayments." + id;
    patch[prefix + ".ledger"] = 1;
    patch[prefix + ".group"] = id;
    patch[prefix + ".state"] = "interrupted";
    if (row.faces == null) patch[prefix + ".faces"] = [];
    patch[prefix + ".legacyReserved"] = true;
  }
  return Object.keys(patch).length ? patch : null;
}
export async function clearOldRollLocks(world) {
  for (const actor of world.actors ?? []) {
    const lock = [...(actor.items ?? [])].find(item => item.id === RESOURCE_LOCK_ID && isResourceLock(item));
    if (!lock) continue;
    const { userId, token } = lock.flags.spycraft2.resourceLock;
    const user = globalThis.game?.users?.get?.(userId);
    if (user?.active) {
      if (typeof user.query !== "function") continue;
      try {
        if (
          (await user.query(
            HOLDS_LOCK_QUERY,
            { actorUuid: actor.uuid, scope: RESOURCE_LOCK_ID, token },
            { timeout: 3000 }
          )) !== false
        )
          continue;
      } catch {
        continue;
      }
    }
    if ([...actor.items].some(i => i.id === RESOURCE_LOCK_ID && i.flags?.spycraft2?.resourceLock?.token === token))
      await actor.deleteEmbeddedDocuments("Item", [lock.id], { spycraft2Migration: 9 });
  }
}
export const MIGRATIONS = [
  { version: 2, label: loc`feat reminders`, item: source => featReminderUpdate(source) },
  { version: 3, label: loc`agent token vision`, actor: agentSightUpdate, token: agentTokenSightUpdate },
  { version: 4, label: loc`skip defeated combatants`, world: skipDefeatedByDefault },
  {
    version: 5,
    label: loc`agent tokens linked to their characters`,
    actor: agentLinkUpdate,
    token: agentTokenLinkUpdate,
    world: retargetTokenCompanions
  },
  { version: 6, label: loc`gear dates for the game clock`, item: gearYearUpdate, world: importPeriodGear },
  {
    version: 7,
    label: loc`characters kept on tokens moved to the Actors list`,
    world: world => rescueTokenCharacters(world)
  },
  { version: 8, label: loc`weapon years from the weapon tables`, item: weaponYearUpdate },
  { version: 9, label: loc`action-die spend records`, actor: migrateRollReceipts, world: clearOldRollLocks },
  // GC Console switch-over (#491): missions move into mission journals (module/apps/gc/missions/migrate-world.mjs,
  // passed in as `world.missions` so this file does not load the console's code).
  { version: 10, label: loc`missions moved into the Journal`, world: world => world.missions?.() },
  { version: 11, label: loc`rule names for renamed items`, item: ruleNameUpdate }
];

/** Migrations still to run for a world at version `from`, oldest first. */
export function pendingMigrations(from, migrations = MIGRATIONS, to = SCHEMA_VERSION) {
  const current = Number.isSafeInteger(from) && from >= 0 ? from : 0;
  const list = migrations.filter(m => m.version > current && m.version <= to).sort((a, b) => a.version - b.version);
  for (const migration of list) {
    if (!Number.isSafeInteger(migration.version) || migration.version < 1) {
      throw new Error(loc`A migration needs a whole-number version of 1 or more.`);
    }
  }
  if (new Set(list.map(m => m.version)).size !== list.length) throw new Error(loc`Two migrations share a version.`);
  return list;
}

const isPlainObject = value => value !== null && typeof value === "object" && !Array.isArray(value);

/** Apply an update (dotted or nested keys) to a copy of source data, the way a document update would. */
export function applyUpdate(source, update) {
  const result = structuredClone(source);
  const assign = (target, key, value) => {
    const path = key.split(".");
    let node = target;
    for (const part of path.slice(0, -1)) {
      if (!isPlainObject(node[part])) node[part] = {};
      node = node[part];
    }
    const last = path.at(-1);
    if (isPlainObject(value) && isPlainObject(node[last]))
      for (const [k, v] of Object.entries(value)) assign(node[last], k, v);
    else node[last] = structuredClone(value);
  };
  for (const [key, value] of Object.entries(update)) assign(result, key, value);
  return result;
}

/**
 * The combined update one document needs from a list of migrations, or null when none applies.
 * Each migration sees the data as the earlier ones left it.
 * @param {"actor"|"item"|"token"} kind
 * @param {{synthetic?: boolean}} [context]  `synthetic` is true for the own copy of an actor an unlinked token holds
 */
export function documentUpdate(kind, source, parentSource, migrations, context = {}) {
  let working = source;
  const combined = {};
  for (const migration of migrations) {
    const update = migration[kind]?.(working, parentSource, context);
    if (update === undefined || update === null) continue;
    if (!isPlainObject(update))
      throw new Error(loc`Migration ${migration.version} returned an invalid ${kind} update.`);
    if (!Object.keys(update).length) continue;
    Object.assign(combined, update);
    working = applyUpdate(working, update);
  }
  return Object.keys(combined).length ? combined : null;
}

// worldMigrating lives in ./state.mjs so reconcilers do not pull migrations into startup.

/**
 * Bring a world's actors and items up to the current schema version.
 * @param {object} world  { version, actors, items, tokens?, setVersion(n), notify?(message), progress?(done, total),
 *                        held?() }: `held` resolves false once this client no longer runs the migration; the run
 *                        then stops before its next world step, leaves the version alone and reports `yielded`.
 *                        — documents need toObject(), update() and, for actors, an `items` collection; an actor
 *                        with updateEmbeddedDocuments() has its items written in one request.
 * @returns {{from: number, to: number, updated: number, failed: number, ran: number[], yielded?: boolean}}
 */
export async function migrateWorld(world, { migrations = MIGRATIONS, to = SCHEMA_VERSION } = {}) {
  const from = Number.isSafeInteger(world.version) ? world.version : 0;
  const list = pendingMigrations(from, migrations, to);
  const report = { from, to, updated: 0, failed: 0, ran: list.map(m => m.version) };
  if (from >= to) return { ...report, to: from };
  if (list.length) {
    world.notify?.(
      loc`Updating world data for The Field Agent's Handbook (${list.map(m => m.label ?? `version ${m.version}`).join("; ")}).`
    );
    const options = { spycraft2Migration: to };
    const failed = (kind, document, error) => {
      report.failed += 1;
      console.error(loc`Field Agent's Handbook | Could not migrate ${kind} ${document.name ?? document.id}`, error);
    };
    const migrate = async (kind, document, parentSource) => {
      try {
        const update = documentUpdate(kind, document.toObject(), parentSource, list, {
          synthetic: document.isToken === true
        });
        if (!update) return;
        await document.update(update, options);
        report.updated += 1;
      } catch (error) {
        failed(kind, document, error);
      }
    };
    // An actor's items go in one request. If that request fails, each item is tried alone, so one bad item never
    // holds back the others and the count of failures stays exact.
    const migrateItems = async actor => {
      const parentSource = actor.toObject();
      const items = [...(actor.items ?? [])];
      if (typeof actor.updateEmbeddedDocuments !== "function" || items.length < 2) {
        for (const item of items) await migrate("item", item, parentSource);
        return;
      }
      const updates = [];
      for (const item of items) {
        try {
          const update = documentUpdate("item", item.toObject(), parentSource, list);
          if (update) updates.push({ item, update });
        } catch (error) {
          failed("item", item, error);
        }
      }
      if (!updates.length) return;
      try {
        await actor.updateEmbeddedDocuments(
          "Item",
          updates.map(({ item, update }) => ({ _id: item.id, ...update })),
          options
        );
        report.updated += updates.length;
      } catch (error) {
        console.warn(
          loc`Field Agent's Handbook | Retrying the items of ${actor.name ?? actor.id} one at a time`,
          error
        );
        for (const { item, update } of updates)
          try {
            await item.update(update, options);
            report.updated += 1;
          } catch (itemError) {
            failed("item", item, itemError);
          }
      }
    };
    const actors = [...(world.actors ?? [])],
      worldItems = [...(world.items ?? [])],
      tokens = [...(world.tokens ?? [])].filter(token => token.baseActor ?? token.actor),
      total = actors.length + worldItems.length + tokens.length;
    let done = 0;
    const step = () => world.progress?.(++done, total);
    setWorldMigrating(true);
    try {
      for (const actor of actors) {
        await migrate("actor", actor, null);
        await migrateItems(actor);
        step();
      }
      for (const item of worldItems) {
        await migrate("item", item, null);
        step();
      }
      for (const token of tokens) {
        // The token's own character, not the copy an unlinked token shows, so a migration can compare against it.
        await migrate("token", token, (token.baseActor ?? token.actor).toObject());
        step();
      }
      // World-wide settings a migration changes, after the documents. Before each, this client makes sure it still
      // runs the migration: another GC's client may have become the lead and taken it over.
      for (const migration of list.filter(m => typeof m.world === "function")) {
        if (world.held && !(await world.held())) {
          report.yielded = true;
          break;
        }
        try {
          await migration.world(world);
        } catch (error) {
          report.failed += 1;
          console.error(
            loc`Field Agent's Handbook | Could not apply the ${migration.label ?? migration.version} setting`,
            error
          );
        }
      }
    } finally {
      setWorldMigrating(false);
    }
  }
  // A run handed over to another client leaves the version to that client's run.
  if (report.yielded || (world.held && !(await world.held()))) return { ...report, yielded: true };
  // A run with failures keeps the old version, so the same migrations are tried again next time.
  if (!report.failed) await world.setVersion(to);
  else
    world.notify?.(
      loc`${report.failed} ${countNoun(report.failed, loc`document`, loc`documents`)} could not be updated; see the console. The update will be retried.`
    );
  return report;
}

/** Every actor that holds its own data: world actors and the synthetic actors of unlinked tokens. */
function worldActors(game) {
  const actors = [...(game.actors ?? [])];
  for (const scene of game.scenes ?? []) {
    for (const token of scene.tokens ?? []) if (!token.actorLink && token.actor) actors.push(token.actor);
  }
  return actors;
}

/**
 * Actors and items kept in the world's own compendiums. A locked compendium cannot be written, so it is left as it
 * is and named in `skipped`; the system's own packs are rebuilt with each release and need no migration.
 * @param {Iterable} packs  compendium collections: { documentName, locked, metadata: { packageType, label },
 *                          getDocuments() }
 */
export async function worldCompendiumDocuments(packs) {
  const actors = [],
    items = [],
    skipped = [];
  for (const pack of packs ?? []) {
    if (pack?.metadata?.packageType !== "world" || !["Actor", "Item"].includes(pack.documentName)) continue;
    if (pack.locked) {
      skipped.push(pack.metadata.label ?? pack.collection ?? "");
      continue;
    }
    try {
      const documents = await pack.getDocuments();
      (pack.documentName === "Actor" ? actors : items).push(...documents);
    } catch (error) {
      skipped.push(pack.metadata.label ?? pack.collection ?? "");
      console.error(loc`Field Agent's Handbook | Could not read a compendium for migration`, error);
    }
  }
  return { actors, items, skipped };
}

/** World setting holding the claim of the client running the migration (module/migrations/exclusive.mjs). */
export const MIGRATION_CLAIM_SETTING = "migrationRun";

/**
 * Run pending migrations. Call during `ready`; only the active GM's client does the work. While another GC's client
 * runs them, this one waits for it, and returns null when that run brought the world up to date.
 * @param {{missions?: Function, wait?: Function}} [steps]  world steps that live elsewhere: `missions` carries out
 *   version 10. `wait(ms)` is the pause between looks at another client's claim (tests shorten it).
 */
export async function runWorldMigrations({ missions = null, wait } = {}) {
  if (!game.users?.activeGM?.isSelf) return null;
  const version = () => game.settings.get("spycraft2", "schemaVersion");
  if (version() >= SCHEMA_VERSION) return null;
  const claim = migrationClaim({
    token: foundry.utils.randomID(),
    userId: game.user?.id,
    read: () => game.settings.get("spycraft2", MIGRATION_CLAIM_SETTING) ?? {},
    write: value => game.settings.set("spycraft2", MIGRATION_CLAIM_SETTING, value),
    done: () => version() >= SCHEMA_VERSION,
    isLead: () => game.users?.activeGM?.isSelf === true,
    userActive: id => game.users?.get(id)?.active === true,
    othersConnected: () => [...(game.users ?? [])].some(user => user.isGM && user.active && user.id !== game.user?.id),
    now: () => game.time.serverTime,
    wait,
    waiting: () => {
      ui.notifications?.info(loc`Another GC's client is updating this world's data. Waiting for it to finish…`);
    }
  });
  if (!(await claim.begin())) return null;
  try {
    return await migrateClaimedWorld(version(), missions, () => claim.held());
  } finally {
    await claim.end();
  }
}

async function migrateClaimedWorld(stored, missions, held) {
  const packed = await worldCompendiumDocuments(game.packs);
  // One notification that fills as the world is updated, where this Foundry version can show progress.
  let bar = null;
  const report = await migrateWorld({
    version: stored,
    actors: [...worldActors(game), ...packed.actors],
    items: [...(game.items ?? []), ...packed.items],
    tokens: [...(game.scenes ?? [])].flatMap(scene => [...(scene.tokens ?? [])]),
    scenes: game.scenes,
    currentScenes: [game.scenes?.viewed, game.scenes?.active],
    worldActors: game.actors,
    // Created under a fixed id: a character another client made first is the one kept.
    createActor: (data, options) =>
      createOnce(
        data._id,
        () => Actor.implementation.create(data, options),
        id => game.actors?.get(id)
      ),
    settings: game.settings,
    missions,
    worldItems: game.items,
    // One request per copy, so a copy another client made first refuses only itself.
    createItems: async entries => {
      for (const { uuid, folder } of entries) {
        const entry = await fromUuid(uuid);
        if (!entry) continue;
        const data = foundry.utils.mergeObject(game.items.fromCompendium(entry, { keepId: true }), { folder });
        await createOnce(
          data._id,
          () => Item.implementation.createDocuments([data], { keepId: true }),
          id => game.items.get(id)
        );
      }
    },
    held,
    setVersion: version => game.settings.set("spycraft2", "schemaVersion", version),
    notify: message => {
      if (bar) {
        ui.notifications?.info(message);
        return;
      }
      bar = ui.notifications?.info(message, { progress: true }) ?? null;
    },
    progress: (done, total) => {
      if (typeof bar?.update === "function") bar.update({ pct: total ? done / total : 1 });
    }
  });
  if (typeof bar?.update === "function") bar.update({ pct: 1 });
  if (packed.skipped.length)
    ui.notifications?.warn(
      loc`These world compendiums were not updated because they are locked or unreadable: ${packed.skipped.join(", ")}. Unlock them and import their entries again, or update the entries by hand.`,
      { permanent: true }
    );
  return { ...report, skippedPacks: packed.skipped };
}
