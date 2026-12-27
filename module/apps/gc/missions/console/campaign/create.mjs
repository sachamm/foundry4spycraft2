/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Makes what New mission and Delete… need in the world (docs/design/gc-console.md 6.2, 4.1, 4.4, 4.2): the mission's
 * journal with its record and Briefing page, its maps folder, and the Missions and Deleted missions folders on first
 * use. A journal cannot be made by a named operation, so the create is a plain document write here (contract
 * decision 5; this file is listed in tools/test-missions-writers.mjs).
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import {
  DELETED_MISSIONS_FLAG,
  MISSION_FLAG,
  MISSIONS_ROOT_FLAG,
  missionInPlay,
  missionRecordOf
} from "../../access.mjs";
import { duplicatePlan } from "../../copies.mjs";
import { prepareMissionImport } from "../../export-import.mjs";
import { missionState, stateFields } from "../../record.mjs";
import { newMissionRecord, newMissionRefusal, notesHTML, tidyMissionForm } from "./new-mission.mjs";
import { deletedMissionsFolder, missionsRootFolder } from "./world.mjs";

const SYSTEM = "spycraft2";
const newId = () => foundry.utils.randomID();
const Folder = () => foundry.documents.Folder.implementation;
const NONE = () => CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE;

/** A folder create that a module's hook cancelled answers nothing; say so instead of failing on its id. */
const made = folder => {
  if (!folder)
    throw new Refusal(loc`Foundry did not make the folder (a module may have stopped it). Nothing was changed.`);
  return folder;
};

/**
 * Make a first-use folder once on this client: two New missions pressed together wait for one create instead of
 * each making a folder. Two GCs on different clients can still each make one; that is harmless, since every reader
 * finds the Missions and Deleted folders by their flags, never by a single folder, and each finder
 * picks the same one (the world's folder order is the same on every client).
 * @param {string} key
 * @param {() => object|null} find
 * @param {() => Promise<object>} make
 */
const making = new Map();
export async function folderOnce(key, find, make) {
  const found = find();
  if (found) return found;
  if (!making.has(key))
    making.set(
      key,
      Promise.resolve()
        .then(make)
        .finally(() => making.delete(key))
    );
  return making.get(key);
}

/** The Missions journal folder, made on first use. */
export function ensureMissionsFolder() {
  return folderOnce("missions", missionsRootFolder, async () =>
    made(
      await Folder().create({
        name: loc`Missions`,
        type: "JournalEntry",
        flags: { [SYSTEM]: { [MISSIONS_ROOT_FLAG]: true } }
      })
    )
  );
}

/** The Deleted missions folder, made on first use inside Missions. */
export function ensureDeletedFolder() {
  return folderOnce("deleted", deletedMissionsFolder, async () => {
    const root = await ensureMissionsFolder();
    return made(
      await Folder().create({
        name: loc`Deleted missions`,
        type: "JournalEntry",
        folder: root.id,
        flags: { [SYSTEM]: { [DELETED_MISSIONS_FLAG]: true } }
      })
    );
  });
}

/** The empty Briefing page a new mission's Intel Phase keeps its notes on, shown to nobody. */
const briefingPage = id => ({
  _id: id,
  name: loc`Briefing`,
  type: "text",
  text: { content: "", format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML },
  ownership: { default: NONE() }
});

/**
 * The pages with New mission's notes on the GC notes page (the Prep view's, `flags.spycraft2.gcNotes`): put before
 * what a copied one already says, or on a new page shown to nobody.
 */
export function withGcNotes(pages, html) {
  if (!html) return pages;
  const at = pages.findIndex(page => page.flags?.[SYSTEM]?.gcNotes === true && page.type === "text");
  if (at < 0)
    return [
      ...pages,
      {
        _id: newId(),
        name: loc`GC notes`,
        type: "text",
        text: { content: html, format: CONST.JOURNAL_ENTRY_PAGE_FORMATS.HTML },
        ownership: { default: NONE() },
        flags: { [SYSTEM]: { gcNotes: true } }
      }
    ];
  return pages.map((page, index) =>
    index === at
      ? {
          ...page,
          // Notes typed here are the GC's own, whatever the copied page allowed players.
          ownership: { default: NONE() },
          text: { ...page.text, content: html + String(page.text?.content ?? "") }
        }
      : page
  );
}

/**
 * Make a Planned mission from the New mission form.
 * @param {object} form  the tidied form (new-mission.mjs)
 * @param {object} world  `campaignWorld()`
 * @returns {Promise<JournalEntry>}
 */
export async function createMission(given, world, { maps = null } = {}) {
  const refusal = newMissionRefusal(given, world);
  if (refusal) throw new Refusal(refusal);
  // The tidied form names the journal and the record alike.
  const form = tidyMissionForm(given);
  const Journal = foundry.documents.JournalEntry.implementation,
    rules = { missions: world.missions, seasons: world.seasons, newId },
    source = form.copyFrom ? game.journal.get(form.copyFrom) : null;
  // Another GC may have deleted or cleared the source while the dialog was open; refuse before making any folder.
  const from = source ? missionRecordOf(source) : null,
    sourceDeleted = !!world.missions?.find(mission => mission.id === form.copyFrom)?.deleted;
  if (form.copyFrom && (!from || sourceDeleted))
    throw new Refusal(loc`The mission to copy from is gone. Pick another.`);
  const folder = await ensureMissionsFolder();
  let data, options;
  if (source) {
    const plan = duplicatePlan(
        { id: source.id, entry: source.toObject(), record: from },
        { missions: world.missions, newId, seasonId: form.seasonId, lastTeam: form.team },
        { mode: missionState(from) === "filed" ? "runAgain" : "asIs" }
      ),
      copied = plan.data.flags[SYSTEM],
      { record, briefingId } = newMissionRecord(form, rules, copied[MISSION_FLAG], {
        pageIds: (plan.data.pages ?? []).map(page => page._id)
      });
    data = {
      ...plan.data,
      pages: briefingId ? [...(plan.data.pages ?? []), briefingPage(briefingId)] : plan.data.pages,
      name: form.name,
      folder: folder.id,
      flags: { ...plan.data.flags, [SYSTEM]: { ...copied, [MISSION_FLAG]: record } }
    };
    // A new Briefing page keeps the id its Intel Phase points at, whatever the copy plan asked for.
    options = briefingId ? { ...plan.options, keepEmbeddedIds: true } : plan.options;
  } else {
    const { record, briefingId } = newMissionRecord(form, rules);
    data = {
      name: form.name,
      folder: folder.id,
      ownership: { default: NONE() },
      flags: { [SYSTEM]: { [MISSION_FLAG]: record } },
      pages: [briefingPage(briefingId)]
    };
    options = { keepEmbeddedIds: true, [SYSTEM]: { keepRecord: true } };
  }
  data.pages = withGcNotes(data.pages ?? [], notesHTML(form.notes));
  const record = data.flags[SYSTEM][MISSION_FLAG];
  const journal = await Journal.create(data, options);
  // The maps folder is made once the journal exists, by the maps workstream, which links it through an operation.
  // A folder that could not be made leaves the mission without one; Mission details can pick one later.
  if (journal && form.mapsFolder && !record.mapsFolderId) {
    let folderId = null;
    try {
      folderId = await (maps ?? (await import("../../maps.mjs"))).makeMapsFolder(journal.id, { name: form.name });
    } catch (error) {
      console.error(loc`Field Agent's Handbook | Maps folder`, error);
    }
    if (!folderId)
      ui.notifications?.warn(loc`${form.name} was made, but its maps folder was not. Pick one in Mission details.`);
  }
  return journal;
}

/**
 * The answers to `adoptImportedMission` that say it never began (the statuses are in ops-core.mjs's header). The
 * rest leave it open: an uncertain `noAnswer`, `leadLeft` and `lost` may still be run by the lead, and `takenOver`
 * was begun. A `failed` is an earlier operation's step, or this one's own; its own leaves `pending` naming the
 * journal, which the caller checks before it deletes anything.
 */
const NOT_BEGUN = new Set(["refused", "busy", "moved", "pending", "failed"]);
const adoptionNotBegun = answer =>
  NOT_BEGUN.has(answer?.status) || (answer?.status === "noAnswer" && answer.uncertain !== true);

/**
 * Import a mission from an exported JSON string or object, preserving its pages and, unless `includeState` is
 * false, its mission state. Without its state it arrives Planned and nothing in play is touched.
 * Live (`active`/`ended`) imports are created as Planned first and then adopted atomically via the lead-GC
 * `adoptImportedMission` operation so concurrent GCs cannot race and any outgoing Filed mission is mirrored first.
 * That Planned journal carries the whole imported record, so when the adoption did not begin it is deleted again:
 * the GC is told to try again, and a second try must not leave two copies. It is kept while the lead may still
 * adopt it, and whenever the setting already names it.
 * @param {string|object} payload
 * @param {object} world  `campaignWorld()`
 * @param {object} [options]
 * @param {boolean} [options.includeState]
 * @param {{ missionOp: Function }} [options.ops]  the write path to use instead of ops.mjs (tests)
 * @returns {Promise<JournalEntry>}
 */
export async function importMission(payload, world, { ops = null, includeState = true } = {}) {
  const prepared = prepareMissionImport(payload, {
    missions: world?.missions ?? [],
    newId,
    noneOwnership: NONE(),
    includeState
  });
  const isLive = prepared.record.state === "active" || prepared.record.state === "ended";
  if (isLive) {
    const current = missionInPlay();
    if (current) {
      throw new Refusal(
        loc`Another mission (${current.record?.name ?? loc`in play`}) is already in play. End and file it before importing an active or ended mission, or import this one without its state.`
      );
    }
  }
  const folder = await ensureMissionsFolder();
  const Journal = foundry.documents.JournalEntry.implementation;
  // Create live imports initially as Planned so no stray active/ended journal exists if adoption does not happen.
  const initialRecord = isLive ? { ...prepared.record, ...stateFields("planned") } : prepared.record;
  const journal = await Journal.create(
    {
      _id: prepared.journalId,
      name: prepared.name,
      folder: folder.id,
      ownership: { default: NONE() },
      flags: { [SYSTEM]: { [MISSION_FLAG]: initialRecord } },
      pages: prepared.pages
    },
    { keepId: true, keepEmbeddedIds: true, [SYSTEM]: { keepRecord: true } }
  );
  if (journal && isLive) {
    let adopted;
    const isAdoptedOrPending = () => {
      const current = game.settings.get(SYSTEM, "mission");
      return current?.missionId === journal.id || current?.pending?.journalId === journal.id;
    };
    try {
      const { missionOp } = ops ?? (await import("../../ops.mjs"));
      adopted = await missionOp("adoptImportedMission", {
        journalId: journal.id,
        record: prepared.record,
        sceneState: prepared.sceneState
      });
    } catch (error) {
      if (!isAdoptedOrPending()) await journal.delete?.().catch(() => null);
      throw error;
    }
    if (!adopted?.ok) {
      if (adoptionNotBegun(adopted) && !isAdoptedOrPending()) await journal.delete?.().catch(() => null);
      // An answer can come without words of its own: the write path gives some refusals an empty message.
      throw new Refusal(adopted?.message || loc`The imported mission could not be put in play.`);
    }
  }
  return journal;
}
