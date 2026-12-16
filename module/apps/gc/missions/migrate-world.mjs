/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * Carrying out the missions migration on the lead GC (docs/design/gc-console.md 11.3; the plan is migrate.mjs).
 *
 * `migrateMissions()` is the world step of migration version 10 (module/migrations/index.mjs): it reads the stored
 * settings and the world's journals, asks `missionsMigrationPlan` what to make, and makes it in the order that file
 * gives (folders, journals, settings, ownership). The Mission summary pages follow from reconciliation, which runs
 * once the migration is done (`ensureMissionPages`). A run that fails half-way throws, so the world keeps its old
 * schema version and the step runs again at the next load; the plan skips what a run already made.
 *
 * `missionsMigration` (world, hidden): "" before, "running" while it runs, "done", or "failed". Other GCs see a line
 * while it runs; the lead sees what moved, or the failure.
 */
import { loc } from "../../../i18n.mjs";
import { missionsMigrationNotice, missionsMigrationPlan } from "./migrate.mjs";
import { ensureOwnership, ownershipRepairs, playerIds } from "./ownership.mjs";
import { clockDate } from "./dates.mjs";

const SYSTEM = "spycraft2";
const STATUS = "missionsMigration";
/** The stored settings the plan reads. */
const READS = ["mission", "missionDrafts", "campaign", "seasons", "sceneState"];

/** Register the status setting and the other GCs' lines. Call once in `init`. */
export function registerMissionsMigration() {
  game.settings.register(SYSTEM, STATUS, {
    scope: "world",
    config: false,
    type: String,
    default: "",
    onChange: value => {
      // The lead says its own lines as it runs; the other GCs hear of it here.
      if (!game.user?.isGM || game.users?.activeGM?.isSelf) return;
      if (value === "running") ui.notifications?.info(loc`Missions are being moved into the Journal…`);
      else if (value === "failed")
        ui.notifications?.warn(
          loc`Moving missions into the Journal failed on the lead GC's client; it will be tried again.`
        );
    }
  });
}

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

/**
 * Build the plan for this world and carry it out. Lead GC only. Returns the plan's counts, or null when there was
 * nothing to move. Throws when a write fails (the migration then counts a failure and runs again next time).
 */
export async function migrateMissions() {
  if (!game.users?.activeGM?.isSelf) return null;
  const settings = Object.fromEntries(READS.map(key => [key, structuredClone(game.settings.get(SYSTEM, key) ?? {})]));
  const plan = missionsMigrationPlan(settings, journalIndex(), {
    newId: () => foundry.utils.randomID(),
    clockDate: clockDate(),
    ownershipRepairs: entry => ownershipRepairs(entry, { players: playerIds(), inherit: "entry" })
  });
  if (plan.nothing) {
    await game.settings.set(SYSTEM, STATUS, "done");
    return null;
  }
  await game.settings.set(SYSTEM, STATUS, "running");
  ui.notifications?.info(loc`Moving missions into the Journal…`);
  try {
    if (plan.folders.length)
      await foundry.documents.Folder.implementation.createDocuments(plan.folders, { keepId: true });
    // The record is meant: the copy hook leaves it as it is (copies.mjs).
    if (plan.journals.create.length)
      await foundry.documents.JournalEntry.implementation.createDocuments(plan.journals.create, {
        keepId: true,
        spycraft2: { keepRecord: true }
      });
    if (plan.journals.update.length)
      await foundry.documents.JournalEntry.implementation.updateDocuments(plan.journals.update);
    for (const [key, value] of Object.entries(plan.settings)) await game.settings.set(SYSTEM, key, value);
    // Step 7: each player keeps reading the pages they read before, by the rule ownership.mjs applies everywhere.
    for (const { id } of plan.ownership) {
      const entry = game.journal?.get(id);
      if (entry) await ensureOwnership(entry, { inherit: "entry" });
    }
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
  await game.settings.set(SYSTEM, STATUS, "done");
  const notice = missionsMigrationNotice(plan.counts);
  if (notice) ui.notifications?.info(notice, { permanent: true });
  return plan.counts;
}
