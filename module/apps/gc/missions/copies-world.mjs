/**
 * Mission copies in the world (GC Console plan v17, 4.1 "Copies" to "Console Duplicate" and 4.7): the create and
 * import hooks, the named operations `copyLinks`, `placeReturned` and `duplicate`, and the console's Duplicate.
 * The rules are the pure functions of `copies.mjs`; this file binds them to Foundry and the mission write path.
 *
 * - `registerMissionCopyHooks()`: called once from `spycraft2.mjs`. Every hook returns at once while
 *   `spycraft2.missionsNext` is off.
 * - `duplicateMission(journal, { mode, seasonId, lastTeam, applyHere })` for the Campaign view.
 *
 * A journal on its way in is reset before it exists (`preCreateJournalEntry`, on the client that makes it): that
 * is the copy's first record, not a change to a stored one. Everything after that goes through `missionOp`, apart
 * from page text, which is no part of the record.
 */
import { loc } from "../../../i18n.mjs";
import { missionsNextEnabled } from "./gate.mjs";
import { missionState } from "./record.mjs";
import { missionOp, registerMissionEffect, registerMissionOp } from "./ops.mjs";
import { ensureOptions } from "./ownership.mjs";
import {
  COPY_JOURNAL_EFFECT,
  DUPLICATE_OPTIONS,
  adventureImportPlan,
  copyLinkUpdates,
  copyLinksChanges,
  duplicateChanges,
  duplicateData,
  incomingMission,
  ordinal,
  ordinaryPageIds,
  placeReturnedChanges
} from "./copies.mjs";

const recordIn = entry => entry?.flags?.spycraft2?.mission ?? null;
const isLead = () => globalThis.game?.users?.activeGM?.isSelf === true;
const newId = () => foundry.utils.randomID();

/**
 * Records this client's create hook has handed out and the world may not hold yet. One call can create several
 * journals (an Adventure import), and each is reset before any exists, so codes, planned order and record ids
 * already given are counted until the journals show up, or ten seconds pass.
 */
const reserved = [];
/** Forget every reservation (tests: each stand-in world starts with none). */
export const forgetCopyReservations = () => void reserved.splice(0);
const RESERVED_MS = 10_000;

/** The stored `mission` setting: the authority for the journal its `missionId` names (plan 4.1). */
const storedSetting = () => {
  try {
    return game.settings.get("spycraft2", "mission") ?? {};
  } catch {
    return {};
  }
};

/** A world journal's record from its authority: the setting when it points at the journal, else the flag. */
function authorityRecord(journal) {
  const setting = storedSetting();
  return setting.missionId && setting.missionId === journal.id ? setting : recordIn(journal);
}

/** Every world mission journal, soft-deleted ones included, as the pure functions read them. */
function worldMissions() {
  const missions = [...(game.journal ?? [])]
    .filter(journal => recordIn(journal))
    .map(journal => ({
      id: journal.id,
      pageIds: ordinaryPageIds(journal.pages.contents),
      record: authorityRecord(journal)
    }));
  const held = new Set(missions.map(mission => mission.record.recordId).filter(Boolean)),
    now = Date.now();
  for (let i = reserved.length - 1; i >= 0; i -= 1)
    if (now - reserved[i].at > RESERVED_MS || held.has(reserved[i].record.recordId)) reserved.splice(i, 1);
  return [...missions, ...reserved.map(entry => ({ id: null, pageIds: [], record: entry.record }))];
}
/** The records still on their way in, after dropping the ones that arrived. */
function reservedNow() {
  worldMissions();
  return [...reserved];
}

/** An operation the lead ran for a journal just made did not go through: say why, once. */
function told(done) {
  if (!done?.ok && done?.status !== "off" && done?.message) ui.notifications.warn(done.message);
  return done;
}

function onPreCreateJournalEntry(doc, _data, options) {
  if (!missionsNextEnabled()) return;
  const entry = doc.toObject(),
    incoming = incomingMission({ ...entry, pack: doc.pack }, options, { missions: worldMissions(), newId });
  if (incoming.kind !== "returned" && incoming.kind !== "copy") return;
  reserved.push({ record: incoming.record, at: Date.now() });
  // Pages keep their ids (core's default, said outright): the record's page ids and links depend on it.
  if (options && typeof options === "object") options.keepEmbeddedIds = true;
  if (incoming.kind === "returned") {
    doc.updateSource({ flags: { ...entry.flags, spycraft2: { ...entry.flags.spycraft2, mission: incoming.record } } });
    ui.notifications.info(
      loc`${entry.name} is back as a filed record, ${ordinal(incoming.record.playedOrder)} played.`
    );
    return;
  }
  // The whole record is replaced, never merged: a merge would keep the source's results under the defaults.
  doc.updateSource(
    {
      ownership: incoming.ownership,
      pages: incoming.pages,
      flags: incoming.flags
    },
    { recursive: false }
  );
  if (incoming.legacy)
    ui.notifications.info(
      loc`${entry.name} is an older record: the copy has its name and team only, without its written page.`
    );
  else if (options?.fromCompendium) ui.notifications.info(loc`${entry.name} is a Planned copy: plan it in Prep.`);
}

/** Whether this client, as lead, has anything to do for a journal just created. */
const leadHandles = (journal, options) =>
  missionsNextEnabled() && isLead() && !journal.pack && !options?.spycraft2?.keepRecord && Boolean(recordIn(journal));

/** The lead finishes what the create hook could not: links that need the copy's id, and room in played order. */
async function onCreateJournalEntry(journal, options, waiting = new Set()) {
  if (!leadHandles(journal, options)) return;
  const record = recordIn(journal),
    entry = journal.toObject(),
    // A Filed record back from a pack was not copied just now: its `copiedFrom` is history, not its source.
    fromId =
      record.state !== "filed" && record.copiedFrom && record.copiedFrom !== journal.id ? record.copiedFrom : null;
  const links = copyLinkUpdates(entry, journal.id, { fromId, known: id => game.journal.has(id) });
  // Page text is no part of the record: the lead writes it as a repair the ownership hooks pass over.
  if (links.pages.length)
    await journal.updateEmbeddedDocuments("JournalEntryPage", links.pages, { render: false, ...ensureOptions() });
  if (links.record)
    told(
      await missionOp("copyLinks", {
        journalId: journal.id,
        storyScenes: links.record.storyScenes ?? {},
        names: links.record.names ?? {}
      })
    );
  // Its place is settled against the filed missions already handled: a record created in the same call and still
  // waiting is left out, and takes its own place in its turn. The last Filed mission stays in the setting until
  // the next Start, and the operation moves it there.
  if (record.state === "filed")
    told(await missionOp("placeReturned", { journalId: journal.id, waiting: [...waiting] }));
}

function inPlayLinks() {
  // The last Filed mission stays in the setting until the next Start, and is not in play.
  const mission = storedSetting(),
    state = missionState(mission);
  if (state !== "active" && state !== "ended") return null;
  return {
    name: mission.name ?? "",
    sceneIds: Object.values(mission.storyScenes ?? {}).flatMap(scene => scene?.maps ?? []),
    // An antagonist names its NPC by UUID (`uuid`, and `typeKey` for the base actor of a token's).
    actorIds: [
      ...(mission.team ?? []),
      ...(mission.antagonists ?? []).flatMap(entry =>
        [entry?.uuid, entry?.typeKey].map(ref => /^Actor\.([A-Za-z0-9]{16})$/.exec(ref ?? "")?.[1]).filter(Boolean)
      )
    ]
  };
}

function onPreImportAdventure(adventure, formData, toCreate, toUpdate) {
  if (!missionsNextEnabled()) return;
  const flagged = flag => [...(game.folders ?? [])].find(folder => folder.flags?.spycraft2?.[flag])?.id ?? null;
  const plan = adventureImportPlan(
    { toCreate, toUpdate },
    {
      newId,
      folderFlags: {
        missionsRoot: flagged("missionsRoot"),
        sharedMaps: flagged("sharedMaps"),
        filedMaps: flagged("filedMaps")
      },
      inPlay: inPlayLinks()
    }
  );
  // The hook's own objects are what core goes on to import, so they are changed in place.
  for (const [target, next] of [
    [toCreate, plan.toCreate],
    [toUpdate, plan.toUpdate]
  ]) {
    for (const key of Object.keys(target)) delete target[key];
    Object.assign(target, next);
  }
  const { mission, scenes, actors } = plan.inPlayLinks;
  if (scenes.length || actors.length)
    ui.notifications.warn(
      loc`This import overwrites what ${mission} uses in play: ${[...scenes, ...actors].join(", ")}.`,
      { permanent: true }
    );
  if (plan.moved.length)
    ui.notifications.info(
      loc`An import never replaces a mission: ${plan.moved.join(", ")} came in as a Planned copy beside the one here.`
    );
}

/** Register the copy and import hooks. They stay silent while `spycraft2.missionsNext` is off. */
export function registerMissionCopyHooks() {
  Hooks.on("preCreateJournalEntry", onPreCreateJournalEntry);
  // One at a time: journals created in one call each read the played order the one before left.
  let queue = Promise.resolve();
  const waiting = new Set();
  Hooks.on("createJournalEntry", (journal, options) => {
    if (!leadHandles(journal, options)) return;
    waiting.add(journal.id);
    queue = queue
      .then(() => {
        waiting.delete(journal.id);
        return onCreateJournalEntry(journal, options, waiting);
      })
      .catch(error => console.error("spycraft2 | mission copy", error));
  });
  Hooks.on("preImportAdventure", onPreImportAdventure);
}

registerMissionOp("copyLinks", { writes: ["journal", "mission"], apply: copyLinksChanges });
registerMissionOp("placeReturned", { writes: ["journal", "mission"], apply: placeReturnedChanges });
registerMissionOp("duplicate", {
  writes: ["journal", "mission"],
  apply: (current, args) => duplicateChanges(current, args, reservedNow())
});
/** Makes the copy's journal under the id chosen first, so running it again after a crash makes no second copy. */
registerMissionEffect(COPY_JOURNAL_EFFECT, async ({ sourceId, id, record, legacy }) => {
  if (game.journal.get(id)) return;
  const source = game.journal.get(sourceId);
  if (!source) {
    ui.notifications.warn(loc`The mission to copy was deleted before its copy was made.`);
    return;
  }
  const made = await CONFIG.JournalEntry.documentClass.create(
    duplicateData(source.toObject(), { id, record, sourceId, legacy }),
    { ...DUPLICATE_OPTIONS, spycraft2: { ...DUPLICATE_OPTIONS.spycraft2, missionOp: true } }
  );
  // Foundry answers a create a module prevented with nothing: that is a failed step, to be tried again.
  if (!made && !game.journal.get(id))
    throw new RangeError(loc`A module on this world stopped a mission copy from being made.`);
});

/**
 * The console's Duplicate (plan 4.1), by the operation `duplicate` on the lead GC. `mode`: "asIs" for a Planned
 * or in-play mission; for a Filed one the Campaign view asks and passes "runAgain" or "exact". The record copied
 * is the authority's. `applyHere` runs it on this GC's console after the lead did not answer. Returns the new
 * journal, or null with the reason shown when no copy was made.
 */
export async function duplicateMission(journal, { mode = "asIs", seasonId, lastTeam, applyHere = false } = {}) {
  if (!missionsNextEnabled()) return null;
  const id = newId(),
    done = await missionOp(
      "duplicate",
      { journalId: journal.id, id, recordId: newId(), mode, seasonId, lastTeam },
      applyHere ? { applyHere: true } : {}
    ),
    copy = game.journal.get(id) ?? null;
  // A repaired operation passes no result on: the copy is there all the same.
  if (copy) ui.notifications.info(done.result?.toast ?? loc`${copy.name}: copy made.`);
  else told(done);
  return copy;
}
