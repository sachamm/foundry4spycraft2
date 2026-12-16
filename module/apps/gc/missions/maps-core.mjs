/**
 * Missions and maps without Foundry (docs/design/gc-console.md 4.4, 4.5): which missions use a map, the badges and
 * menu entries the Scenes directory shows for it, where a maps folder goes, and what filing a mission moves.
 * `maps.mjs` binds these to the world; the Node tests call them with plain objects.
 *
 * Every function reads one snapshot, `world`:
 *
 *   {
 *     missions: [{ id, name, record }],     // every mission journal not deleted, with its completed record
 *     inPlayId, storySceneId,               // the mission in play (Active or Ended) and the story scene being played
 *     folders: [{ id, name, parentId, flags }],   // Scene folders only
 *     scenes: [{ id, name, folderId }],     // the world's maps (Foundry Scenes)
 *     seasons: { [id]: { name, introMapId } },
 *     maxDepth                              // CONST.FOLDER_MAX_DEPTH
 *   }
 *
 * A mission's maps folder is linked by `record.mapsFolderId` alone. Three Scene folders carry a flag under
 * `flags.spycraft2`: `missionsRoot` ("Missions"), `sharedMaps` ("Shared maps") and `filedMaps` ("Filed"); the last
 * two sit inside the first. A map is linked to a story scene by its id in `storyScenes[id].maps`; the first is that
 * story scene's main map.
 */
import { loc } from "../../../i18n.mjs";
import { missionState } from "./record.mjs";

const SYSTEM = "spycraft2";
/** The flag on the Scene folder that holds maps folders ("Missions"). */
export const MAPS_ROOT_FLAG = "missionsRoot";
/** The flag on the Scene folder for maps that several missions use ("Shared maps"). */
export const SHARED_MAPS_FLAG = "sharedMaps";
/** The flag on the Scene folder that holds the maps folders of filed missions ("Filed"). */
export const FILED_MAPS_FLAG = "filedMaps";
/** How many badges a map shows before the rest collapse into "+N" (4.5). */
export const BADGE_LIMIT = 2;

// Two GCs can each make a flagged folder at the same moment; every client then takes the same one, by id (compared
// by code unit, so a browser's language does not change the order).
const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const allFlagged = (world, flag) => (world.folders ?? []).filter(folder => folder.flags?.[SYSTEM]?.[flag]).sort(byId);
const flagged = (world, flag) => allFlagged(world, flag)[0] ?? null;
const folderOf = (world, id) => (id ? ((world.folders ?? []).find(folder => folder.id === id) ?? null) : null);
const live = state => state !== "filed";
const bySort = scenes =>
  Object.entries(scenes ?? {})
    .map(([id, scene]) => ({ id, ...scene }))
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.id.localeCompare(b.id));
const byOrder = (a, b) => (a.record.order ?? 0) - (b.record.order ?? 0) || String(a.name).localeCompare(String(b.name));

/** The flagged Scene folders: `{ root, shared, filed }`, each a folder or null. */
export const mapsFolders = world => ({
  root: flagged(world, MAPS_ROOT_FLAG),
  shared: flagged(world, SHARED_MAPS_FLAG),
  filed: flagged(world, FILED_MAPS_FLAG)
});

/**
 * Flagged folders made twice: when two GCs each made one and neither saw the other's in time, both may be in use.
 * `[{ flag, keepId, extraIds }]`: the one every client reads (`mapsFolders`) is kept; what the others hold moves
 * into it and they are taken away (`maps.mjs`, on one GC client).
 */
export function duplicateMapsFolders(world) {
  return [MAPS_ROOT_FLAG, SHARED_MAPS_FLAG, FILED_MAPS_FLAG]
    .map(flag => {
      const [keep, ...extra] = allFlagged(world, flag);
      return { flag, keepId: keep?.id ?? null, extraIds: extra.map(folder => folder.id) };
    })
    .filter(entry => entry.extraIds.length);
}

/** How deep a folder sits: 1 at the top level. 0 for no folder. */
export function folderDepth(world, id) {
  let depth = 0;
  for (let folder = folderOf(world, id); folder && depth < 20; folder = folderOf(world, folder.parentId)) depth += 1;
  return depth;
}

/** The ids of a folder and every folder beneath it. */
export function foldersUnder(world, id) {
  const ids = new Set(folderOf(world, id) ? [id] : []);
  for (let grew = true; grew;) {
    grew = false;
    for (const folder of world.folders ?? [])
      if (!ids.has(folder.id) && ids.has(folder.parentId)) grew = Boolean(ids.add(folder.id));
  }
  return ids;
}

/** How many levels a folder takes: 1 when it holds no folder. */
export function folderHeight(world, id) {
  const base = folderDepth(world, id);
  let deepest = base;
  for (const under of foldersUnder(world, id)) deepest = Math.max(deepest, folderDepth(world, under));
  return folderOf(world, id) ? deepest - base + 1 : 0;
}

/** The maps in a folder and in the folders beneath it, in the directory's name order. */
export function mapsIn(world, folderId) {
  const ids = foldersUnder(world, folderId);
  return (world.scenes ?? [])
    .filter(scene => ids.has(scene.folderId))
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
}

const isUnder = (world, id, ancestor) =>
  Boolean(ancestor) && id !== ancestor.id && foldersUnder(world, ancestor.id).has(id);

/**
 * How a mission's story scenes are named beside a map: `{ [id]: { id, short, long, kind, dramatic } }`. Numbers
 * count the planned story scenes in plan order; the Intel Phase and an extra story scene have none.
 */
export function storySceneLabels(record) {
  const labels = {};
  let number = 0;
  for (const scene of bySort(record?.storyScenes)) {
    const title = scene.title || loc`Untitled`;
    const base = { id: scene.id, kind: scene.kind, dramatic: scene.kind === "dramatic" };
    if (scene.kind === "intel") labels[scene.id] = { ...base, short: loc`Intel`, long: loc`Intel Phase` };
    else if (scene.extra) labels[scene.id] = { ...base, short: loc`extra`, long: loc`Extra: ${title}` };
    else {
      number += 1;
      labels[scene.id] = { ...base, short: String(number), long: loc`${title} (${number})` };
    }
  }
  return labels;
}

/**
 * Every link from a story scene to a map: `{ [sceneId]: [use] }`, the mission in play first, then by planned order
 * and plan order. A use is `{ missionId, name, code, state, inPlay, storySceneId, short, long, kind, dramatic,
 * main, now }`: `main` when the map is that story scene's first, `now` when that story scene is being played.
 */
export function mapUses(world) {
  const uses = {};
  const missions = [...(world.missions ?? [])].sort(
    (a, b) => Number(b.id === world.inPlayId) - Number(a.id === world.inPlayId) || byOrder(a, b)
  );
  for (const { id, name, record } of missions) {
    const state = missionState(record);
    const inPlay = id === world.inPlayId;
    const labels = storySceneLabels(record);
    for (const scene of bySort(record?.storyScenes))
      (scene.maps ?? []).forEach((mapId, index) => {
        (uses[mapId] ??= []).push({
          missionId: id,
          name,
          code: record.code ?? "",
          state,
          inPlay,
          storySceneId: scene.id,
          ...labels[scene.id],
          main: index === 0,
          now: inPlay && state === "active" && world.storySceneId === scene.id
        });
      });
  }
  return uses;
}

/** Maps in a mission's maps folder that none of its story scenes lists: `[{ id, name }]` (4.4). */
export function unlistedMapsOf(world, journalId) {
  const record = (world.missions ?? []).find(mission => mission.id === journalId)?.record;
  if (!record?.mapsFolderId) return [];
  const listed = new Set(Object.values(record.storyScenes ?? {}).flatMap(scene => scene.maps ?? []));
  return mapsIn(world, record.mapsFolderId)
    .filter(scene => !listed.has(scene.id))
    .map(({ id, name }) => ({ id, name }));
}

const filedLine = count => {
  if (!count) return null;
  return count === 1 ? loc`and 1 filed mission` : loc`and ${count} filed missions`;
};

/**
 * The badges of every map that has any (4.5): `{ [sceneId]: { badges: [{ text, kind }], lines } }`. Only missions
 * in play and Planned give badges: "now" on the main map being played, the mission's code with the story scene's
 * number ("CL 2", "CL extra"), "Intel" for an Intel Phase, the code alone for an unlisted map in a maps folder.
 * Past two, the rest collapse into "+N" (`kind: "more"`). `lines` is the tooltip, one line per use, ending with
 * the count of filed missions that use the map.
 */
export function mapBadges(world, uses = mapUses(world)) {
  const result = {};
  const entry = id => (result[id] ??= { badges: [], lines: [], filed: new Set(), seen: new Set() });
  // "now" and "Intel" show once per map; any other badge once per mission, so two missions' "1" are two badges.
  const add = (id, text, kind, owner = "") => {
    const { badges, seen } = entry(id);
    if (!text || seen.has(`${owner}|${text}`)) return;
    seen.add(`${owner}|${text}`);
    badges.push({ text, kind });
  };
  for (const [sceneId, list] of Object.entries(uses)) {
    if (list.some(use => use.now && use.main)) add(sceneId, loc`now`, "now");
    for (const use of list) {
      if (!live(use.state)) {
        entry(sceneId).filed.add(use.missionId);
        continue;
      }
      if (use.kind === "intel") add(sceneId, use.short, "use");
      else add(sceneId, [use.code, use.short].filter(Boolean).join(" "), "use", use.missionId);
      entry(sceneId).lines.push(use.dramatic ? loc`${use.name}: ${use.long}, dramatic` : loc`${use.name}: ${use.long}`);
    }
  }
  for (const mission of [...(world.missions ?? [])].sort(byOrder)) {
    if (!live(missionState(mission.record))) continue;
    for (const scene of unlistedMapsOf(world, mission.id)) {
      add(scene.id, mission.record.code ?? "", "folder", mission.id);
      entry(scene.id).lines.push(loc`In ${mission.name}'s maps folder, not in a story scene`);
    }
  }
  for (const [sceneId, { badges, lines, filed }] of Object.entries(result)) {
    if (!badges.length) {
      delete result[sceneId];
      continue;
    }
    const extra = badges.length - BADGE_LIMIT;
    const shown = extra > 0 ? [...badges.slice(0, BADGE_LIMIT), { text: `+${extra}`, kind: "more" }] : badges;
    const last = filedLine(filed.size);
    result[sceneId] = { badges: shown, lines: last ? [...lines, last] : lines };
  }
  return result;
}

/**
 * Who uses a map, filed missions included, for "Missions using this map…": `[{ missionId, name, state, line }]`,
 * then one entry per season whose Intel Phase map it is (`{ seasonId, line }`).
 */
export function missionsUsingMap(world, sceneId, uses = mapUses(world)) {
  const byMission = new Map();
  for (const use of uses[sceneId] ?? []) {
    const entry = byMission.get(use.missionId) ?? {
      missionId: use.missionId,
      name: use.name,
      state: use.state,
      places: []
    };
    entry.places.push(use.long);
    byMission.set(use.missionId, entry);
  }
  const lines = [...byMission.values()].map(({ places, ...entry }) => ({ ...entry, line: usingLine(entry, places) }));
  for (const [seasonId, season] of Object.entries(world.seasons ?? {}))
    if (sceneId && season?.introMapId === sceneId)
      lines.push({ seasonId, line: loc`${season.name}: its Intel Phase map` });
  return lines;
}

function usingLine({ name, state }, places) {
  const where = places.join(", ");
  if (state === "filed") return where ? loc`${name} (filed): ${where}` : loc`${name} (filed)`;
  if (state === "planned") return where ? loc`${name} (planned): ${where}` : loc`${name} (planned)`;
  return where ? loc`${name} (in play): ${where}` : loc`${name} (in play)`;
}

/**
 * Who lists an NPC as an antagonist, for "Missions using this NPC": `[{ missionId, name, state, line }]`. A row
 * names its actor by `uuid`, and one recorded from an unlinked token also names the world NPC in `typeKey`; the
 * story scenes that place the row are named after the mission.
 */
export function missionsUsingActor(world, actorUuid) {
  if (!actorUuid) return [];
  const lines = [];
  for (const { id, name, record } of [...(world.missions ?? [])].sort(byOrder)) {
    const rows = (record?.antagonists ?? []).filter(row => row.uuid === actorUuid || row.typeKey === actorUuid);
    if (!rows.length) continue;
    const keys = new Set(rows.map(row => row.key ?? row.id).filter(Boolean));
    const labels = storySceneLabels(record);
    const places = bySort(record.storyScenes)
      .filter(scene => (scene.antagonists ?? []).some(listed => keys.has(listed.key)))
      .map(scene => labels[scene.id].long);
    const entry = { missionId: id, name, state: missionState(record) };
    lines.push({ ...entry, line: usingLine(entry, places) });
  }
  return lines;
}

/**
 * What a map's menu in the Scenes directory offers (4.5):
 *   - `link`: true while any mission is in play or Planned ("Link this map to a story scene…")
 *   - `unlinks`: one per link from a mission in play or Planned: `{ missionId, storySceneId, label }`
 *   - `using`: true when any mission or season uses the map ("Missions using this map…")
 *   - `goTo`: for an Active mission, the story scenes that list this map and are not being played:
 *     `{ missionId, storySceneId, label, long }` (a story scene id is unique only within its mission)
 */
export function sceneMenu(world, sceneId, uses = mapUses(world)) {
  const mine = uses[sceneId] ?? [];
  const liveUses = mine.filter(use => live(use.state));
  return {
    link: (world.missions ?? []).some(mission => live(missionState(mission.record))),
    unlinks: liveUses.map(use => ({
      missionId: use.missionId,
      storySceneId: use.storySceneId,
      label: loc`Unlink from ${use.name}: ${use.long}`
    })),
    using:
      mine.length > 0 ||
      (Boolean(sceneId) && Object.values(world.seasons ?? {}).some(season => season?.introMapId === sceneId)),
    goTo: liveUses
      .filter(use => use.inPlay && use.state === "active" && !use.now)
      .map(use => ({
        missionId: use.missionId,
        storySceneId: use.storySceneId,
        long: use.long,
        label: loc`Go to ${use.long} here…`
      }))
  };
}

/** The missions and story scenes "Link this map to a story scene…" lists: in play first, then Planned in order. */
export function linkChoices(world, sceneId) {
  return [...(world.missions ?? [])]
    .filter(mission => live(missionState(mission.record)))
    .sort((a, b) => Number(b.id === world.inPlayId) - Number(a.id === world.inPlayId) || byOrder(a, b))
    .map(({ id, name, record }) => {
      const labels = storySceneLabels(record);
      return {
        missionId: id,
        name,
        storyScenes: bySort(record.storyScenes).map(scene => ({
          id: scene.id,
          label: labels[scene.id].long,
          linked: (scene.maps ?? []).includes(sceneId)
        }))
      };
    })
    .filter(mission => mission.storyScenes.length);
}

/** The record change that lists (or stops listing) a map in a story scene; null when nothing changes. */
export function linkChange(record, { storySceneId, sceneId, linked = true }) {
  const scene = record?.storyScenes?.[storySceneId];
  if (!scene || !sceneId) return null;
  const maps = scene.maps ?? [];
  if (maps.includes(sceneId) === linked) return null;
  const next = linked ? [...maps, sceneId] : maps.filter(id => id !== sceneId);
  return { storyScenes: { ...record.storyScenes, [storySceneId]: { ...scene, maps: next } } };
}

/**
 * Where a new maps folder goes (4.4): inside the Missions folder, made first when there is none, or at the top
 * level when the Missions folder already sits as deep as Foundry allows.
 * @returns {{ rootId: string|null, createRoot: boolean, topLevel: boolean, note: string|null }}
 */
export function mapsFolderPlace(world) {
  const { root } = mapsFolders(world);
  const topLevel = Boolean(root) && folderDepth(world, root.id) >= world.maxDepth;
  return {
    rootId: root?.id ?? null,
    createRoot: !root,
    topLevel,
    note: topLevel
      ? loc`Foundry nests folders ${world.maxDepth} deep at most, so this maps folder is made at the top level of the Scenes directory.`
      : null
  };
}

/**
 * Where a maps folder goes when it comes out of Filed: Missions, or the top level (null) when the world has no
 * Missions folder, Missions is itself inside Filed or inside this folder, or the folder would then sit too deep.
 */
export function unfiledParent(world, folderId) {
  const { root } = mapsFolders(world);
  if (!root || root.id === folderId || inFiledMaps(world, root.id) || foldersUnder(world, folderId).has(root.id))
    return null;
  return folderDepth(world, root.id) + folderHeight(world, folderId) > world.maxDepth ? null : root.id;
}

/** The other missions, in play or Planned, whose maps folder is this one. */
const otherOwners = (world, folderIds, journalId) =>
  (world.missions ?? []).filter(
    mission =>
      mission.id !== journalId && folderIds.has(mission.record?.mapsFolderId) && live(missionState(mission.record))
  );

/**
 * What File's "Move its maps folder into Missions › Filed" does for one mission (4.4):
 *   - `offered`: false when the mission has no maps folder, it already sits in Filed, or it is (or holds)
 *     Missions, Shared maps or Filed
 *   - `ticked` and `reason`: unticked, with the reason, when another mission in play or Planned keeps its maps in
 *     the same folder or in one inside it, or the move would nest folders deeper than Foundry allows
 *   - `shared`: maps in it that a Planned or in-play mission, or a season's Intel Phase, uses; they move to
 *     Missions › Shared maps first: `[{ sceneId, name, line }]`, and `lines` holds each one's line for the dialog
 */
export function filingMoves(world, journalId, uses = mapUses(world)) {
  const mission = (world.missions ?? []).find(entry => entry.id === journalId);
  const folder = folderOf(world, mission?.record?.mapsFolderId);
  const { root, shared, filed } = mapsFolders(world);
  const none = { offered: false, ticked: false, reason: null, folderId: folder?.id ?? null, shared: [], lines: [] };
  if (!folder || inFiledMaps(world, folder.id)) return none;
  // Missions, Shared maps and Filed themselves, and any folder that holds one of them, are never filed.
  const inside = foldersUnder(world, folder.id);
  // Every flagged folder counts, also a second one not yet merged away (maps.mjs mergeDuplicateMapsFolders).
  const reserved = [MAPS_ROOT_FLAG, SHARED_MAPS_FLAG, FILED_MAPS_FLAG].flatMap(flag => allFlagged(world, flag));
  if (reserved.some(entry => inside.has(entry.id))) return none;
  const plan = { ...none, offered: true, ticked: true };
  const owner = otherOwners(world, inside, journalId)[0];
  const rootDepth = root ? folderDepth(world, root.id) : 1;
  const filedDepth = filed ? folderDepth(world, filed.id) : rootDepth + 1;
  if (owner)
    return {
      ...plan,
      ticked: false,
      reason:
        owner.record.mapsFolderId === folder.id
          ? loc`${owner.name} keeps its maps in this folder too.`
          : loc`${owner.name} keeps its maps in a folder inside this one.`
    };
  if (filedDepth + folderHeight(world, folder.id) > world.maxDepth)
    return {
      ...plan,
      ticked: false,
      reason: loc`Foundry nests folders ${world.maxDepth} deep at most, and this folder would sit deeper than that inside Filed.`
    };
  // Shared maps must not sit in Filed (nor Missions, where a new Shared maps would be made): maps still in use would
  // be filed with the mission. The GC moves that folder out of Filed first.
  const sharedHome = shared ?? root;
  const sharedFiled = Boolean(sharedHome) && inFiledMaps(world, sharedHome.id);
  for (const scene of mapsIn(world, folder.id)) {
    const use = (uses[scene.id] ?? []).find(entry => entry.missionId !== journalId && live(entry.state));
    const season = Object.values(world.seasons ?? {}).find(entry => entry?.introMapId === scene.id);
    const line = use
      ? loc`${scene.name} moves to Shared maps: ${use.name} uses it.`
      : season
        ? loc`${scene.name} moves to Shared maps: it is ${season.name}'s Intel Phase map.`
        : null;
    if (line) plan.shared.push({ sceneId: scene.id, name: scene.name, line });
  }
  const lines = plan.shared.map(entry => entry.line);
  if (plan.shared.length && sharedFiled)
    return {
      ...plan,
      lines,
      ticked: false,
      reason: loc`${sharedHome.name} sits inside Filed, so the maps other missions use would be filed too. Move it out of Filed first.`
    };
  return { ...plan, lines };
}

/** True for a folder anywhere inside Filed (any folder flagged Filed, until a second one is merged away). */
export const inFiledMaps = (world, folderId) =>
  allFlagged(world, FILED_MAPS_FLAG).some(filed => isUnder(world, folderId, filed));

/**
 * What Duplicate offers for a filed mission's maps folder (4.4, "Move Cold Lantern's maps folder out of Filed for
 * the copy"): `offered` when the mission is filed and its folder sits in Filed, `ticked` when no mission in play or
 * Planned owns it.
 */
export function unfileMapsPlan(world, journalId) {
  const mission = (world.missions ?? []).find(entry => entry.id === journalId);
  const folder = folderOf(world, mission?.record?.mapsFolderId);
  // Only a filed mission is asked about: a mission in play or Planned whose folder sits in Filed still uses it.
  if (!folder || missionState(mission.record) !== "filed" || !inFiledMaps(world, folder.id))
    return { offered: false, ticked: false, folderId: null, label: null };
  return {
    offered: true,
    // As File: a mission in play or Planned that keeps its maps in this folder or one inside it leaves it unticked.
    ticked: otherOwners(world, foldersUnder(world, folder.id), journalId).length === 0,
    folderId: folder.id,
    label: loc`Move ${mission.name}'s maps folder out of Filed for the copy (${mission.name} keeps its map links)`
  };
}

/**
 * Whether renaming a mission offers to rename its maps folder (4.4): only while the folder still carries the
 * mission's old name. @returns {{ folderId, from, to }|null}
 */
export function mapsFolderRename(world, journalId, oldName, newName) {
  const mission = (world.missions ?? []).find(entry => entry.id === journalId);
  const folder = folderOf(world, mission?.record?.mapsFolderId);
  if (!folder || !newName || folder.name !== oldName || oldName === newName) return null;
  return { folderId: folder.id, from: oldName, to: newName };
}
