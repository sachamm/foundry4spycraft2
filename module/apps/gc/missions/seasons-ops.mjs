/**
 * The season operations on the mission write path (docs/design/gc-console.md 4.8, 11.2).
 *
 * `seasons.mjs` holds each rule as a pure function over whole values. Here each is registered as a named operation:
 * the lead GC's snapshot is cut down to what the rule reads, and what it returns becomes the write path's patches.
 *
 *   await seasonOp("setSeason", { id }, { postUndo });
 *
 * | Operation | Args | Writes | Undo |
 * | --- | --- | --- | --- |
 * | `ensureFirstSeason` | `{ id, name? }` | seasons, campaign | none |
 * | `createSeason` | `{ id, season }` | seasons | none |
 * | `updateSeason` | `{ id, changes }` | seasons, campaign | when the qualities in force changed |
 * | `deleteSeason` | `{ id }` | seasons | `createSeason` with the season as it was |
 * | `moveSeasonMissions` | `{ from, to }` | every mission of `from` | none |
 * | `setSeason` | `{ id }` | campaign | the season and qualities in force before |
 * | `restoreSeasonInForce` | `{ seasonId, qualities, season? }` | seasons, campaign | none (it is the Undo) |
 *
 * An operation with an Undo answers `result: { undo: { label, op, args } }`: the note's line and the operation that
 * takes the step back. `seasonOp` hands that to `postUndo(label, op, args)` when the answer is `done` (a poster that
 * fails is logged and the answer still returned); a caller that
 * uses `missionOp` directly reads `result.undo` itself. Nothing is posted for any other status, or when a repair
 * finished the operation (`result` is then null).
 */
import { loc } from "../../../i18n.mjs";
import { readSetting } from "../../../settings.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { missionOp, registerMissionOp } from "./ops.mjs";
import {
  createSeason,
  deleteSeason,
  ensureFirstSeason,
  getSeasons,
  moveSeasonMissions,
  normalSeason,
  restoreSeasonInForce,
  seasonById,
  setSeason,
  updateSeason
} from "./seasons.mjs";

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** A top-level patch that turns `before` into `after`: changed keys, and removed keys as undefined. */
export function topLevelPatch(before = {}, after = {}) {
  const patch = {};
  for (const [key, value] of Object.entries(after ?? {})) if (!same(before?.[key], value)) patch[key] = value;
  for (const key of Object.keys(before ?? {})) if (!Object.hasOwn(after ?? {}, key)) patch[key] = undefined;
  return patch;
}

/**
 * What the season rules read, from the write path's snapshot. The mission in play is read from the setting, and it
 * counts even when its journal is gone (the write path routes its change to the setting). Any other journal that is
 * deleted holds no mission: it cannot be written and does not keep a season in use.
 */
export function seasonWorld(current = {}) {
  const inPlayId = current.setting?.missionId ?? null,
    inPlay =
      inPlayId && current.inPlayRecord ? { id: inPlayId, seasonId: current.inPlayRecord.seasonId ?? null } : null;
  return {
    seasons: { ...(current.seasons ?? {}) },
    campaign: { qualities: [], ...(current.campaign ?? {}) },
    missions: [
      ...(inPlay ? [inPlay] : []),
      ...(current.journals ?? [])
        .filter(journal => !(inPlay && journal.id === inPlayId) && !journal.deleted)
        .map(journal => ({ id: journal.id, seasonId: journal.record?.seasonId ?? null }))
    ]
  };
}

/** A season rule's whole-value changes as the write path's patches, with the Undo (if any) as the result. */
export function seasonChanges(world, changes = {}, undo = null) {
  const out = {};
  if (changes.seasons) out.seasons = topLevelPatch(world.seasons, changes.seasons);
  if (changes.campaign) out.campaign = topLevelPatch(world.campaign, changes.campaign);
  if (changes.missions)
    out.journals = Object.fromEntries(
      Object.entries(changes.missions).map(([id, change]) => [id, { record: { seasonId: change.seasonId } }])
    );
  if (undo) out.result = { undo };
  return out;
}

const nameOf = (seasons, id) => normalSeason(seasonById(seasons, id) ?? {}).name;
const restore = undo => ({ op: "restoreSeasonInForce", args: undo });

/** Each operation's definition for `registerMissionOp`, by name. */
export const SEASON_OP_DEFINITIONS = Object.freeze({
  ensureFirstSeason: {
    writes: ["seasons", "campaign"],
    apply(current, args) {
      const world = seasonWorld(current);
      return seasonChanges(world, ensureFirstSeason(world, args));
    }
  },
  createSeason: {
    writes: ["seasons"],
    apply(current, args) {
      const world = seasonWorld(current);
      return seasonChanges(world, createSeason(world, args));
    }
  },
  updateSeason: {
    writes: ["seasons", "campaign"],
    apply(current, args) {
      const world = seasonWorld(current),
        changes = updateSeason(world, args);
      return seasonChanges(
        world,
        changes,
        changes.undo
          ? {
              label: loc`${nameOf(changes.seasons, args?.id)}: the qualities in force changed`,
              ...restore(changes.undo)
            }
          : null
      );
    }
  },
  deleteSeason: {
    writes: ["seasons"],
    apply(current, args) {
      const world = seasonWorld(current),
        changes = deleteSeason(world, args);
      return seasonChanges(world, changes, {
        label: loc`Deleted the season ${normalSeason(changes.undo.season).name}`,
        op: "createSeason",
        args: { id: changes.undo.id, season: changes.undo.season }
      });
    }
  },
  moveSeasonMissions: {
    writes: ["mission", "journal"],
    apply(current, args) {
      const world = seasonWorld(current),
        changes = moveSeasonMissions(world, args);
      return { ...seasonChanges(world, changes), result: { moved: Object.keys(changes.missions ?? {}).length } };
    }
  },
  setSeason: {
    writes: ["campaign"],
    apply(current, args) {
      const world = seasonWorld(current),
        changes = setSeason(world, args);
      if (!changes.undo) return seasonChanges(world, changes);
      const from = nameOf(world.seasons, changes.undo.seasonId),
        to = nameOf(world.seasons, args?.id);
      return seasonChanges(world, changes, {
        label: from ? loc`Season in force: ${from} → ${to}` : loc`Season in force: ${to}`,
        ...restore(changes.undo)
      });
    }
  },
  restoreSeasonInForce: {
    writes: ["seasons", "campaign"],
    apply(current, args) {
      const world = seasonWorld(current);
      return seasonChanges(world, restoreSeasonInForce(world, args));
    }
  }
});

for (const [name, definition] of Object.entries(SEASON_OP_DEFINITIONS)) registerMissionOp(name, definition);

/**
 * Run a season operation on the lead GC and leave its Undo note.
 * @param {string} name one of the names above
 * @param {object} args
 * @param {{ postUndo?: (label: string, op: string, args: object) => any }} [options] `postUndo` posts the note;
 *   `run` stands in for `missionOp` in tests; every other key goes to `missionOp`
 * @returns {Promise<object>} the write path's answer (`{ ok, status, message?, result? }`)
 */
export async function seasonOp(name, args = {}, { postUndo = null, run = missionOp, ...options } = {}) {
  const answer = await run(name, args, options);
  const undo = answer?.status === "done" ? answer.result?.undo : null;
  // The operation is already written: a note that fails to post is logged, and the answer stays the operation's.
  if (undo && typeof postUndo === "function")
    try {
      await postUndo(undo.label, undo.op, undo.args);
    } catch (error) {
      console.error(error);
    }
  return answer;
}

/**
 * Give a world its first season when it has none (or put the first in force when none is), on the lead GC's client
 * only and only while the new missions code is switched on. Runs once the world is ready.
 * @returns {Promise<object|null>} the write path's answer, or null when nothing was missing or this client does not act
 */
export async function ensureSeasons({ run = missionOp } = {}) {
  const game = globalThis.game;
  if (!missionsNextEnabled() || !game?.user?.isGM || game.users?.activeGM !== game.user) return null;
  const id = foundry.utils.randomID(),
    campaign = { qualities: [], ...(readSetting("campaign", {}) ?? {}) },
    missing = ensureFirstSeason({ seasons: getSeasons(), campaign }, { id });
  if (!missing.seasons && !missing.campaign) return null;
  return run("ensureFirstSeason", { id });
}

/** Called once in `init`: when the world is ready (after migrations), the lead GC's client sees to the first season. */
export function installSeasonOps() {
  Hooks.once("spycraft2.ready", () => {
    ensureSeasons().catch(error => console.error(error));
  });
}
