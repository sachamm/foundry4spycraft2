/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Carrying out the missions migration on the lead GC (docs/design/gc-console.md 11.3; the plan is migrate.mjs).
 *
 * `migrateMissions()` is the world step of migration version 10 (module/migrations/index.mjs): it reads the stored
 * settings and the world's journals, asks `missionsMigrationPlan` what to make, and makes it in the order that file
 * gives (folders, ownership, journals, settings, summary pages). A run that fails half-way throws, so the world keeps its old
 * schema version and the step runs again at the next load; the plan skips what a run already made.
 *
 * Two GC clients can run it at once (#636). The plan's ids are worked out from the world and what each document is
 * for, so both ask for the same folders and journals; each is created alone with `keepId`, and one the server
 * refuses because the other client made it first counts as made once it is seen to be the same document.
 *
 * `missionsMigration` (world, hidden): "" before, "running" while it runs, "done", or "failed". Other GCs see a line
 * while it runs; the lead sees what moved, or the failure.
 */
import { loc } from "../../../i18n.mjs";
import { missionsMigrationNotice, missionsMigrationPlan } from "./migrate.mjs";
import { ensureOptions, ensureOwnership, inheritingPageChanges, ownershipRepairs, playerIds } from "./ownership.mjs";
import { ensureMissionPages } from "./summary-page/ensure.mjs";
import { clockDate } from "./dates.mjs";
import { same } from "./ops-core.mjs";
import { createOnce, stableId } from "../../../migrations/exclusive.mjs";

const SYSTEM = "spycraft2";
const STATUS = "missionsMigration";
/** The stored settings the plan reads. */
const READS = ["mission", "missionDrafts", "campaign", "seasons", "sceneState"];

const plain = document => (typeof document?.toObject === "function" ? document.toObject() : document);

/** The world's journal folders and journal entries, as migrate.mjs reads them. */
export function journalIndex(world = game) {
  const folders = [...(world.folders ?? [])]
    .filter(folder => folder.type === "JournalEntry")
    .map(folder => ({
      id: folder.id,
      name: folder.name,
      type: folder.type,
      folder: folder.folder?.id ?? null,
      flags: plain(folder).flags ?? {}
    }));
  const entries = [...(world.journal ?? [])].map(entry => {
    const source = plain(entry);
    return {
      id: entry.id,
      name: entry.name,
      folder: entry.folder?.id ?? null,
      flags: source.flags ?? {},
      createdTime: source._stats?.createdTime ?? 0,
      ownership: { ...(source.ownership ?? {}) },
      pages: [...(entry.pages ?? [])].map(page => ({
        id: page.id,
        name: page.name,
        type: page.type,
        ownership: { ...(plain(page).ownership ?? {}) }
      }))
    };
  });
  return { folders, entries };
}

/** A module may cancel a create or an update without an error: fail the run when a planned document is not there. */
function mustExist(kind, ids) {
  if (ids.length) throw new Error(`spycraft2 | Missions migration: ${kind} not written: ${ids.join(", ")}`);
}

/**
 * The planned journals that are not in the world, or whose record lacks what was written: a made journal must hold
 * a record, an updated one the plain values the update gave (`state`, `playedOrder`).
 */
function missingJournals(plan) {
  const recordOf = id => game.journal?.get(id)?.flags?.spycraft2?.mission;
  const made = plan.journals.create.filter(entry => !recordOf(entry._id)).map(entry => entry._id);
  const changed = plan.journals.update
    .filter(({ _id, flags }) => {
      const record = recordOf(_id),
        wrote = flags?.spycraft2?.mission ?? {};
      return (
        !record ||
        Object.entries(wrote).some(
          ([key, value]) => (value === null || typeof value !== "object") && record[key] !== value
        )
      );
    })
    .map(entry => entry._id);
  return [...made, ...changed];
}

/**
 * Build the plan for this world and carry it out. Lead GC only. Returns the plan's counts, or null when there was
 * nothing to move. Throws when a write fails (the migration then counts a failure and runs again next time).
 */
export async function migrateMissions() {
  if (!game.users?.activeGM?.isSelf) return null;
  // Every write is read back (a module may cancel one without an error): the migration counts as done only once
  // "done" is stored, and any failure, from the first write on, marks it failed and throws, so the schema version
  // stays and the next load runs it again.
  const setChecked = async (key, value) => {
    await game.settings.set(SYSTEM, key, value);
    mustExist("settings", same(game.settings.get(SYSTEM, key), value) ? [] : [key]);
  };
  let plan;
  try {
    // The former `missionsNext` switch is stored as on for good: Glass Wake macros imported before the switch-over
    // read it and run the old setup when it is off (see state.mjs, where it stays registered for them alone).
    if (game.settings.get(SYSTEM, "missionsNext") !== true) await setChecked("missionsNext", true);
    const settings = Object.fromEntries(READS.map(key => [key, structuredClone(game.settings.get(SYSTEM, key) ?? {})]));
    plan = missionsMigrationPlan(settings, journalIndex(), {
      newId: (...parts) => stableId("missionsMigration", game.world?.id ?? "", ...parts),
      clockDate: clockDate(),
      sceneEpoch: String(game.settings.get(SYSTEM, "usagePeriods")?.scene ?? "initial"),
      missionPeriod: game.settings.get(SYSTEM, "usagePeriods")?.mission ?? null,
      ownershipRepairs: entry => ownershipRepairs(entry, { players: playerIds(), inherit: "entry" })
    });
    if (plan.nothing) {
      // A run that failed after its journals were written finishes here: every mission journal gets the summary
      // it lacks before the migration counts as done.
      if (game.settings.get(SYSTEM, STATUS) !== "done") await ensureMissionPages();
      await setChecked(STATUS, "done");
      return null;
    }
    await setChecked(STATUS, "running");
    ui.notifications?.info(loc`Moving missions into the Journal…`);
    await carryOut(plan);
    await setChecked(STATUS, "done");
  } catch (error) {
    await game.settings.set(SYSTEM, STATUS, "failed").catch(() => null);
    ui.notifications?.error(
      loc`Moving missions into the Journal failed; see the browser console. It will be tried again when the world is next loaded.`,
      {
        permanent: true
      }
    );
    throw error;
  }
  const notice = missionsMigrationNotice(plan.counts);
  if (notice) ui.notifications?.info(notice, { permanent: true });
  return plan.counts;
}

/**
 * A document found under a planned id must be the one planned (another client's copy of it), never some other
 * document that happens to hold the id. A create cancelled without an error (null) is left to the checks after it.
 */
function sameDocument(kind, planned, made, isPlanned) {
  mustExist(`${kind} (its id is held by another document)`, made && !isPlanned(made) ? [planned._id] : []);
}

/** The plan's writes, in order; throws at the first one that did not land. */
async function carryOut(plan) {
  const Folder = foundry.documents.Folder.implementation;
  for (const folder of plan.folders)
    sameDocument(
      "folder",
      folder,
      await createOnce(
        folder._id,
        () => Folder.createDocuments([folder], { keepId: true }),
        id => game.folders?.get(id)
      ),
      made => made.flags?.spycraft2?.missionsRoot === true
    );
  mustExist(
    "folders",
    plan.folders.filter(folder => !game.folders?.get(folder._id)).map(folder => folder._id)
  );
  // Step 7 runs before any old entry gets its record: each player keeps reading the pages they read before, by
  // the rule ownership.mjs applies everywhere. Once no page inherits, the rule with inherit "none" (the summary
  // repair, reconciliation at the next ready even after a failed run) has nothing left to hide.
  for (const { id } of plan.ownership) {
    const entry = game.journal?.get(id);
    if (entry) await ensureOwnership(entry, { inherit: "entry" });
  }
  // A module may cancel the page updates without an error: no record goes on while a page still inherits.
  mustExist(
    "page ownership",
    plan.ownership
      .map(({ id }) => id)
      .filter(id => {
        const entry = game.journal?.get(id);
        return entry && inheritingPageChanges(entry).length > 0;
      })
  );
  // The record is meant: the copy hook leaves it as it is (copies.mjs). The journal writes carry the system's
  // own mark, so neither the summary hooks nor the ownership hooks act on them while the migration runs.
  const JournalEntry = foundry.documents.JournalEntry.implementation;
  for (const entry of plan.journals.create)
    sameDocument(
      "journal",
      entry,
      await createOnce(
        entry._id,
        () => JournalEntry.createDocuments([entry], { keepId: true, spycraft2: { keepRecord: true, ensure: true } }),
        id => game.journal?.get(id)
      ),
      made => same(made.flags?.spycraft2?.missionSource, entry.flags.spycraft2.missionSource)
    );
  if (plan.journals.update.length)
    await foundry.documents.JournalEntry.implementation.updateDocuments(plan.journals.update, ensureOptions());
  // The settings are cleared only once every journal holds its record, so a cancelled write fails the run and it
  // is tried again at the next load.
  mustExist("journals", missingJournals(plan));
  for (const [key, value] of Object.entries(plan.settings)) await game.settings.set(SYSTEM, key, value);
  // A module may cancel a setting change without an error (ops.mjs checks the same): the migration is not done
  // until the handoff landed, so reconciliation never adopts the old `mission` setting into a second journal.
  mustExist(
    "settings",
    Object.entries(plan.settings)
      .filter(([key, value]) => !same(game.settings.get(SYSTEM, key), value))
      .map(([key]) => key)
  );
  // Then every mission journal gets its Mission summary, those an earlier failed run wrote included (no page
  // inherits any more, so the rule there changes nothing).
  await ensureMissionPages();
}
