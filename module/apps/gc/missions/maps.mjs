/**
 * Missions and maps, bound to Foundry (docs/design/gc-console.md 4.4): the maps folder of a mission, linking a map
 * to a story scene, and the folder moves File makes. The rules are in `maps-core.mjs`; the Scenes directory's
 * badges and menus are in `maps-directory.mjs`. Nothing here runs unless `spycraft2.missionsNext` is on.
 *
 * Readers (any GC client):
 *   mapsWorld()                      the snapshot every rule in maps-core.mjs reads
 *   unlistedMaps(journalId)          [{ id, name }]: maps in the maps folder that no story scene lists
 *   filingMovesFor(journalId)        File's preview: { offered, ticked, reason, folderId, shared, lines }
 *   unfileMapsFor(journalId)         Duplicate's question for a filed mission: { offered, ticked, folderId, label }
 *   mapsFolderPlaceNow()             { rootId, createRoot, topLevel, note } for New mission's "Make a maps folder"
 *
 * Operations (run with `missionOp`):
 *   setMapsFolder { journalId, folderId | null }
 *   linkMap / unlinkMap { journalId, storySceneId, sceneId }
 *
 * Effect for a transition's `then`: `{ effect: "fileMaps", args: { journalId, folderId } }` (File; `folderId` is
 * the preview's). It runs once the mission is filed, works the moves out again then, and does nothing when the
 * mission is not filed, its maps folder is no longer that one, or the folder already sits in Filed.
 *
 * Folder writes are plain document writes (a folder is not a mission record):
 *   makeMapsFolder(journalId, { name })   makes the folder (and Missions first) and runs setMapsFolder
 *   createMapInMapsFolder(journalId)      Foundry's Create Scene dialog, in the mission's maps folder
 *   moveMapsFolderOutOfFiled(folderId)    for a copy of a filed mission
 *   openMapsFolder(journalId)             shows the folder in the Scenes directory
 *   mergeDuplicateMapsFolders()           one Missions, Shared maps and Filed again (run by the active GM by itself)
 */
import { loc } from "../../../i18n.mjs";
import { Refusal } from "../../../error-notices.mjs";
import { systemDialog } from "../../dialog-theme.mjs";
import { esc } from "../../../html.mjs";
import { getSceneState } from "../state.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { missionInPlay, missionJournals, missionRecordOf } from "./access.mjs";
import { missionState } from "./record.mjs";
import { missionOp, registerMissionEffect, registerMissionOp } from "./ops.mjs";
import { registerConsoleFact } from "./console/registry.mjs";
import {
  FILED_MAPS_FLAG,
  MAPS_ROOT_FLAG,
  SHARED_MAPS_FLAG,
  duplicateMapsFolders,
  filingMoves,
  folderDepth,
  folderHeight,
  foldersUnder,
  inFiledMaps,
  linkChange,
  mapsFolderPlace,
  mapsFolderRename,
  mapsFolders,
  unfileMapsPlan,
  unfiledParent,
  unlistedMapsOf
} from "./maps-core.mjs";

const SYSTEM = "spycraft2";
/** The effect File names in its `then` to move a filed mission's maps folder. */
export const FILE_MAPS_EFFECT = "fileMaps";

const setting = key => {
  try {
    return game.settings.get(SYSTEM, key) ?? {};
  } catch {
    return {};
  }
};

/** This world as `maps-core.mjs` reads it. */
export function mapsWorld() {
  const inPlay = missionInPlay();
  return {
    missions: missionJournals().map(journal => ({
      id: journal.id,
      name: journal.name,
      record: missionRecordOf(journal)
    })),
    inPlayId: inPlay?.id ?? null,
    // Through the period-aware reader: a saved story scene from an earlier scene usage period is not being played.
    storySceneId: getSceneState().storySceneId ?? null,
    folders: [...(game.folders ?? [])]
      .filter(folder => folder.type === "Scene")
      .map(folder => ({
        id: folder.id,
        name: folder.name,
        parentId: folder.folder?.id ?? null,
        flags: folder.flags ?? {}
      })),
    scenes: [...(game.scenes ?? [])].map(scene => ({
      id: scene.id,
      name: scene.name,
      folderId: scene.folder?.id ?? null
    })),
    seasons: setting("seasons"),
    maxDepth: CONST.FOLDER_MAX_DEPTH
  };
}

export const unlistedMaps = journalId => unlistedMapsOf(mapsWorld(), journalId);
// Prep reads the list through the console's registry, so it need not import this file.
registerConsoleFact("unlistedMaps", () => unlistedMaps);
export const filingMovesFor = journalId => filingMoves(mapsWorld(), journalId);
export const unfileMapsFor = journalId => unfileMapsPlan(mapsWorld(), journalId);
export const mapsFolderPlaceNow = () => mapsFolderPlace(mapsWorld());

const targetRecord = current => {
  if (!current.record) throw new Refusal(loc`That mission's journal is gone.`);
  return current.record;
};

registerMissionOp("setMapsFolder", {
  writes: ["mission", "journal"],
  // `ifNone` (a newly made folder): a folder another GC linked meanwhile stays, and the answer names it.
  apply(current, { folderId = null, ifNone = false, filedBefore = false }) {
    const record = targetRecord(current);
    const has = record.mapsFolderId;
    // A folder made for a request that waited (New mission, the picker's "Create a map…") is not linked to a mission
    // filed meanwhile (`filedBefore` says it was already filed when the folder was asked for: that one is linked). A
    // folder the GC picks by hand is linked in any state (owner's principle 1: the GC can change everything).
    if (ifNone && !filedBefore && missionState(record) === "filed")
      throw new Refusal(loc`${current.name} has been filed since this folder was asked for.`);
    if (ifNone && has && has !== folderId && (!globalThis.game?.folders || game.folders.get(has)))
      return { result: { folderId: has } };
    // The lead checks the folder is still a Scene folder: it may have been deleted since the picker opened.
    if (folderId && globalThis.game?.folders && game.folders.get(folderId)?.type !== "Scene")
      throw new Refusal(loc`That folder is no longer in the Scenes directory.`);
    return has === folderId ? { result: { folderId } } : { record: { mapsFolderId: folderId }, result: { folderId } };
  }
});

const linkOp = linked => ({
  writes: ["mission", "journal"],
  apply(current, { storySceneId, sceneId }) {
    const record = targetRecord(current);
    // These two serve the Scenes directory, which offers them for missions in play and Planned only.
    if (missionState(record) === "filed")
      throw new Refusal(loc`${current.name} has been filed since this menu opened.`);
    if (!record.storyScenes?.[storySceneId]) throw new Refusal(loc`That story scene is no longer in the plan.`);
    // The lead checks the map still exists: it may have been deleted while the dialog was open. Unlinking needs no map.
    if (linked && globalThis.game?.scenes && !game.scenes.get(sceneId))
      throw new Refusal(loc`That map is no longer in the world.`);
    const change = linkChange(record, { storySceneId, sceneId, linked });
    return change ? { record: change } : {};
  }
});
registerMissionOp("linkMap", linkOp(true));
registerMissionOp("unlinkMap", linkOp(false));

/** Folder work on this client runs one piece at a time, so two requests never make the same folder twice. */
let folderWork = Promise.resolve();
const oneAtATime = fn => {
  const run = folderWork.then(fn, fn);
  folderWork = run.catch(() => {});
  return run;
};

/**
 * Delete a folder that may already be gone: the active GM's merge and the client that made a doubled flagged folder
 * can both take it away. A delete that fails while the folder is gone is not an error; one that fails while it is
 * still there is thrown.
 */
async function deleteFolder(id) {
  try {
    await game.folders?.get(id)?.delete();
  } catch (error) {
    if (game.folders?.get(id)) throw error;
  }
  return !game.folders?.get(id);
}

/** The id of the Scene folder that carries `flag`, made inside `parentId` when the world has none. */
const FOLDER_KEY = { [MAPS_ROOT_FLAG]: "root", [SHARED_MAPS_FLAG]: "shared", [FILED_MAPS_FLAG]: "filed" };
async function flaggedFolderId(flag, name, parentId) {
  const key = FOLDER_KEY[flag];
  const found = mapsFolders(mapsWorld())[key];
  if (found) return found.id;
  // Foundry nests folders only so deep: inside a parent at that depth the folder is made at the top level instead.
  // A parent deleted meanwhile has depth 0: the folder is then made at the top level too.
  const world = mapsWorld();
  const depth = parentId ? folderDepth(world, parentId) : 0;
  const folder = await foundry.documents.Folder.implementation.create({
    name,
    type: "Scene",
    folder: depth > 0 && depth < world.maxDepth ? parentId : null,
    flags: { [SYSTEM]: { [flag]: true } }
  });
  // A module's hook can stop the folder being made without an error.
  if (!folder) throw new RangeError(loc`The ${name} folder could not be made in the Scenes directory.`);
  // Another GC may have made one in the same moment. Every client reads the same one of the two, so that one is
  // used. Ours is not deleted here: the active GM's merge (mergeDuplicateMapsFolders, run when a Scene folder is
  // made) takes it away with its checks, so only one place removes a flagged folder. A module's hook that strips the
  // flag leaves no folder every client can find, so nothing is moved into an ordinary one.
  const used = mapsFolders(mapsWorld())[key]?.id;
  if (!used) throw new RangeError(loc`The ${name} folder could not be made in the Scenes directory.`);
  return used;
}
const rootFolderId = () => flaggedFolderId(MAPS_ROOT_FLAG, loc`Missions`, null);

/**
 * Two GCs can each make a flagged folder and each keep theirs when neither saw the other's in time (Foundry has no
 * transactions). Once both are known, one GC client (Foundry's active GM) moves what the extra one holds into the
 * one every client reads and takes the extra away, so missions are never split between two Missions or two Filed
 * folders. Safe to run again: it works from the world as it is then. Until it has run, `inFiledMaps` counts every
 * Filed folder as Filed.
 */
export const mergeDuplicateMapsFolders = () => oneAtATime(mergeDuplicatesNow);
async function mergeDuplicatesNow() {
  let merged = 0;
  if (!mergerHere()) return merged;
  for (const { flag, keepId, extraIds } of duplicateMapsFolders(mapsWorld()))
    for (const extraId of extraIds)
      try {
        if (await mergeOne(flag, keepId, extraId)) merged += 1;
      } catch (error) {
        // One folder that cannot be merged now does not stop the others; it is tried again next time.
        console.error(loc`Field Agent's Handbook | Maps folder`, error);
      }
  return merged;
}
async function mergeOne(flag, keepId, extraId) {
  // Checked again before every write: another GC may delete either folder or clear a flag during a wait, and another
  // GC may have become the active GM or the feature been switched off. The kept folder must still be the one every
  // client reads for this flag, and the extra one must still carry the flag.
  const still = () => {
    if (!mergerHere()) return false;
    const world = mapsWorld();
    const extra = world.folders.find(folder => folder.id === extraId);
    return (
      mapsFolders(world)[FOLDER_KEY[flag]]?.id === keepId &&
      Boolean(extra?.flags?.[SYSTEM]?.[flag]) &&
      keepId !== extraId
    );
  };
  if (!still()) return false;
  // Before each move and the delete: no mission has been linked to the extra folder meanwhile (it then keeps what
  // is still in it).
  const loose = () => still() && !mapsWorld().missions.some(mission => mission.record?.mapsFolderId === extraId);
  // A mission whose maps folder the GC set to the extra folder itself keeps it, with its maps: the folder only loses
  // its flag and becomes an ordinary folder. No mission link is changed, so no operation is needed here.
  if (mapsWorld().missions.some(mission => mission.record?.mapsFolderId === extraId)) {
    await game.folders
      ?.get(extraId)
      ?.update({ [`flags.${SYSTEM}.${flag}`]: foundry.data.operators.ForcedDeletion.create() });
    return !game.folders?.get(extraId)?.flags?.[SYSTEM]?.[flag];
  }
  const into = folder => ({ _id: folder.id, folder: keepId });
  // Each list is read just before its move: another GC may move a map or folder during a wait. A folder that
  // holds the kept one, or would sit deeper than Foundry allows inside it, stays (and so does the extra).
  const world = mapsWorld();
  const childFolders = world.folders.filter(
    folder =>
      folder.parentId === extraId &&
      !foldersUnder(world, folder.id).has(keepId) &&
      folderDepth(world, keepId) + folderHeight(world, folder.id) <= world.maxDepth
  );
  if (!loose()) return false;
  if (childFolders.length) await foundry.documents.Folder.implementation.updateDocuments(childFolders.map(into));
  if (!loose()) return false;
  const childMaps = mapsWorld().scenes.filter(scene => scene.folderId === extraId);
  if (childMaps.length) await foundry.documents.Scene.implementation.updateDocuments(childMaps.map(into));
  // Taken away only once empty and no mission links it (one may have been linked to it meanwhile): a move a module stopped leaves it, to be tried again next time.
  const after = mapsWorld();
  const empty =
    !after.folders.some(folder => folder.parentId === extraId) &&
    !after.scenes.some(scene => scene.folderId === extraId) &&
    !after.missions.some(mission => mission.record?.mapsFolderId === extraId);
  return empty && loose() ? deleteFolder(extraId) : false;
}
/** Only one client merges: the active GM's, while the feature is on. */
const mergerHere = () =>
  missionsNextEnabled() && Boolean(game.user?.isGM) && (game.users?.activeGM ?? null) === game.user;
const mergeIfNeeded = () => {
  if (mergerHere() && duplicateMapsFolders(mapsWorld()).length > 0)
    mergeDuplicateMapsFolders().catch(error => console.error(loc`Field Agent's Handbook | Maps folder`, error));
};

/** File's folder moves (4.4), safe to run twice: shared maps to Shared maps, then the folder into Filed. */
export const fileMaps = args => oneAtATime(() => fileMapsNow(args));
async function fileMapsNow({ journalId, folderId = null }) {
  // Another GC can move maps or folders during any wait here, so the plan is read again after each one and only
  // what it then says is moved. (Foundry has no transactions: a change that lands between the last read and the
  // update that follows it in the same task cannot be seen.)
  const planNow = () => {
    const world = mapsWorld();
    const plan = filingMoves(world, journalId);
    // Only a filed mission's folder moves, and only the folder File showed when it names one.
    const record = world.missions.find(mission => mission.id === journalId)?.record;
    const mine = Boolean(record) && missionState(record) === "filed" && (!folderId || folderId === plan.folderId);
    return plan.offered && plan.ticked && mine ? plan : null;
  };
  let plan = planNow();
  if (!plan) return false;
  // Missions is made (again) only when a folder still has to be made inside it.
  const known = mapsFolders(mapsWorld());
  const rootId =
    (plan.shared.length && !known.shared) || !known.filed ? await rootFolderId() : (known.root?.id ?? null);
  if (plan.shared.length) {
    const sharedId = await flaggedFolderId(SHARED_MAPS_FLAG, loc`Shared maps`, rootId);
    if (!(plan = planNow())) return false;
    if (plan.shared.length)
      await foundry.documents.Scene.implementation.updateDocuments(
        plan.shared.map(scene => ({ _id: scene.sceneId, folder: sharedId }))
      );
    // A module's hook can stop a move without an error. The folder stays out of Filed until every shared map is out
    // of it, so the step fails here and can be tried again.
    // A map deleted meanwhile has nothing left to move.
    const left = plan.shared.filter(
      scene => game.scenes?.get(scene.sceneId) && game.scenes.get(scene.sceneId).folder?.id !== sharedId
    );
    if (left.length) throw new RangeError(loc`${left[0].name} could not be moved to Shared maps.`);
  }
  const filedId = await flaggedFolderId(FILED_MAPS_FLAG, loc`Filed`, rootId);
  if (!(plan = planNow())) return false;
  // A map that became shared during the waits goes with the next try, not into Filed.
  if (plan.shared.length) throw new RangeError(loc`${plan.shared[0].name} could not be moved to Shared maps.`);
  await game.folders.get(plan.folderId)?.update({ folder: filedId });
  // A module's hook can stop or redirect the move without an error, so where the folder ended up is checked.
  if (game.folders?.get(plan.folderId)?.folder?.id !== filedId)
    throw new RangeError(loc`The maps folder could not be moved into Filed.`);
  return true;
}
registerMissionEffect(FILE_MAPS_EFFECT, fileMaps);

/**
 * Make a mission's maps folder, named after the mission, inside Missions (made first when the world has none; at
 * the top level when Missions sits too deep), and link it. A mission that has a folder keeps it.
 * @returns {Promise<string|null>} the folder's id, or null when the mission is gone or the link was refused
 */
export async function makeMapsFolder(journalId, { name } = {}) {
  // Only the folder's making waits in this client's folder queue. The link is a mission operation and is awaited
  // outside it: the lead runs File's `fileMaps` effect inside its operation queue and that effect waits for the
  // folder queue, so holding the folder queue across an operation could leave each waiting for the other.
  const made = await oneAtATime(async () => {
    const journal = game.journal?.get(journalId);
    const record = missionRecordOf(journal);
    if (!record) return { linked: null };
    if (record.mapsFolderId && game.folders?.get(record.mapsFolderId)) return { linked: record.mapsFolderId };
    const filedBefore = missionState(record) === "filed";
    const place = mapsFolderPlaceNow();
    const parent = place.topLevel ? null : await rootFolderId();
    const folder = await foundry.documents.Folder.implementation.create({
      name: name || journal.name,
      type: "Scene",
      folder: parent
    });
    // A module's hook can stop the folder being made without an error.
    return folder ? { folder, filedBefore } : { linked: null };
  });
  if (!made.folder) return made.linked;
  const { folder, filedBefore } = made;
  // Two requests at once each make a folder; the operation links the first and answers the second with it.
  const result = await missionOp("setMapsFolder", { journalId, folderId: folder.id, ifNone: true, filedBefore });
  // Another GC may have linked a folder in the meantime: the lead's answer says whose folder won. (A repaired
  // operation answers without a result; the record is read then.)
  const linked = result.ok
    ? (result.result?.folderId ?? missionRecordOf(game.journal?.get(journalId))?.mapsFolderId ?? null)
    : null;
  if (linked === folder.id) return folder.id;
  // Ours is taken away again only when the lead is known to have refused it (refused, changed) or another folder is
  // known to have won. After an answer that leaves the outcome unknown (no answer, lost, taken over, failed) it may
  // be linked after all, so it stays. And only while it is still empty and no mission links it.
  const sure = linked || ["refused", "changed"].includes(result.status);
  const world = mapsWorld();
  const unused =
    !world.folders.some(entry => entry.parentId === folder.id) &&
    !world.scenes.some(scene => scene.folderId === folder.id) &&
    !world.missions.some(mission => mission.record?.mapsFolderId === folder.id);
  // A cleanup that fails is logged: the answer below still holds, and the folder is only an empty spare.
  if (sure && unused)
    await deleteFolder(folder.id).catch(error => console.error(loc`Field Agent's Handbook | Maps folder`, error));
  if (!result.ok && result.message) ui.notifications?.warn(result.message);
  return linked;
}

/** The picker's "Create a map in Paper Moon's maps folder…": Foundry's own Create Scene dialog, in that folder. */
export async function createMapInMapsFolder(journalId) {
  const folderId = await makeMapsFolder(journalId);
  if (!folderId) return null;
  return foundry.documents.Scene.implementation.createDialog({ folder: folderId });
}

/** Move a maps folder out of Filed, back beside the other maps folders (for a copy of a filed mission). */
export const moveMapsFolderOutOfFiled = folderId => oneAtATime(() => moveOutOfFiledNow(folderId));
async function moveOutOfFiledNow(folderId) {
  const folder = game.folders?.get(folderId);
  const world = mapsWorld();
  if (!folder || !inFiledMaps(world, folderId)) return false;
  await folder.update({ folder: unfiledParent(world, folderId) });
  // A module's hook can stop the move without an error: answer by where the folder is now.
  return !inFiledMaps(mapsWorld(), folderId);
}

/** Show a mission's maps folder in the Scenes directory, opened. */
export async function openMapsFolder(journalId) {
  const folder = game.folders?.get(missionRecordOf(game.journal?.get(journalId))?.mapsFolderId);
  if (!folder) return false;
  for (let at = folder; at; at = at.folder) game.folders._expanded[at.uuid] = true;
  ui.sidebar?.changeTab?.("scenes", "primary");
  await ui.scenes?.render();
  ui.scenes?.element?.querySelector?.(`[data-folder-id="${folder.id}"]`)?.scrollIntoView({ block: "nearest" });
  return true;
}

/** Names of mission journals as they were before a rename, so the rename can offer the folder's (4.4). */
const namesBefore = new Map();

async function offerFolderRename(journal) {
  const before = namesBefore.get(journal.id);
  namesBefore.delete(journal.id);
  const offer = mapsFolderRename(mapsWorld(), journal.id, before, journal.name);
  if (!offer) return;
  const allowed = () => missionsNextEnabled() && Boolean(game.user?.isGM);
  const yes = await systemDialog.confirm({
    window: { title: loc`Rename the maps folder` },
    content: `<p>${esc(loc`${offer.to} keeps its maps in the Scene folder "${offer.from}". Rename the folder to "${offer.to}" too?`)}</p>`,
    yes: { label: loc`Rename folder` },
    no: { label: loc`Keep its name` },
    rejectClose: false
  });
  // Asked again after the answer: the folder may have been renamed or unlinked while the question was open.
  // The feature may have been switched off meanwhile too.
  const still = yes && allowed() ? mapsFolderRename(mapsWorld(), journal.id, before, journal.name) : null;
  if (still?.folderId === offer.folderId && still.to === offer.to)
    await game.folders?.get(offer.folderId)?.update({ name: offer.to });
}

/** The rename offer and the merge of doubled flagged folders. Called once in `init`; the hooks return at once while the switch is off. */
export function registerMissionMaps() {
  Hooks.once("ready", mergeIfNeeded);
  Hooks.on("createFolder", folder => {
    if (folder?.type === "Scene") mergeIfNeeded();
  });
  Hooks.on("preUpdateJournalEntry", (journal, change) => {
    if (!missionsNextEnabled() || !game.user?.isGM || !("name" in (change ?? {}))) return;
    if (missionRecordOf(journal)?.mapsFolderId) namesBefore.set(journal.id, journal.name);
  });
  Hooks.on("updateJournalEntry", (journal, change, _options, userId) => {
    if (!missionsNextEnabled() || userId !== game.user?.id || !("name" in (change ?? {}))) return;
    if (namesBefore.has(journal.id))
      offerFolderRename(journal).catch(error => console.error(loc`Field Agent's Handbook | Maps folder`, error));
  });
}
