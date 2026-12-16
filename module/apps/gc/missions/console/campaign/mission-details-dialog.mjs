/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Mission details dialog (docs/design/gc-console.md 6.2): New mission's form over a mission that exists, opened
 * at a field when asked. The rules are in mission-details.mjs.
 *
 *   await openMissionDetails(journalId, { field: "caliber" })   // true when saved, false when cancelled
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { systemDialog, formValues } from "../../../../dialog-theme.mjs";
import { esc } from "../../../../../html.mjs";
import { missionOp } from "../../ops.mjs";
import { missionState } from "../../record.mjs";
import { seasonInForce } from "../../seasons.mjs";
import {
  DETAIL_FIELDS,
  UNKNOWN_OWING,
  detailsChanges,
  detailsNotes,
  detailsSteps,
  detailsValues,
  owingLine
} from "./mission-details.mjs";
import { missionFormOf, newMissionContext, NEW_MISSION_TEMPLATE, wireNewMission } from "./new-mission-dialog.mjs";
import { campaignWorld } from "./world.mjs";

/** An agent as cards call it: the code name, else the name; the id when the actor is gone. */
const callName = (agents = [], id) => {
  const agent = agents.find(entry => entry.id === id);
  return String(agent?.codename ?? "").trim() || agent?.name || id;
};

/** The form's context for one mission: New mission's, with the mission's values and its state's lines. */
/**
 * Mission details' maps folder choices: none, every Scene folder by its path, and a folder the world no longer has
 * (kept as stored until the GC picks another). `folders`: `[{ id, name, parentId }]`.
 */
export function mapsFolderOptions(folders = [], currentId = null) {
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  const path = folder => {
    const names = [];
    for (let at = folder, guard = 0; at && guard < 20; at = byId.get(at.parentId), guard++) names.unshift(at.name);
    return names.join(" › ");
  };
  const options = folders
    .map(folder => ({ value: folder.id, label: path(folder), selected: folder.id === currentId }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return [
    { value: "", label: loc`No maps folder`, selected: !currentId },
    ...(currentId && !byId.has(currentId) ? [{ value: currentId, label: loc`Unknown folder`, selected: true }] : []),
    ...options
  ];
}

/** The Scene folders of the world (not compendium ones), for the picker. */
const sceneFolders = () =>
  [...(globalThis.game?.folders ?? [])]
    .filter(folder => folder.type === "Scene" && !folder.pack)
    .map(folder => ({ id: folder.id, name: folder.name, parentId: folder.folder?.id ?? null }));

export function missionDetailsContext(world, mission, { field = "name", uid = "mission-details", folders = [] } = {}) {
  const values = detailsValues(mission.record, mission.name),
    notes = detailsNotes(mission.record, {
      seasonInForce: seasonInForce(world.seasons, world.campaign)?.name ?? null,
      isSetting: !!world.settingId && world.settingId === mission.id,
      name: mission.name,
      owing: Array.isArray(mission.owing) ? mission.owing.map(id => callName(world.agents, id)) : null
    }),
    at = DETAIL_FIELDS.includes(field) ? field : "name";
  const context = newMissionContext(world, uid, values);
  return {
    ...context,
    adjustOpen: context.adjustOpen || at === "threat",
    // In play the line names the level Start fixed (or the GC set since), not the team's sum.
    ...(notes.threatFixed && notes.threatLevel !== "" ? { threat: loc`${notes.threatLevel}, fixed at Start.` } : {}),
    first: { [at]: true },
    details: {
      ...notes,
      ownYear: values.ownYear ?? "",
      threatOverride: values.threatOverride ?? "",
      published: values.published,
      mapsFolders: mapsFolderOptions(folders, mission.record?.mapsFolderId ?? null)
    }
  };
}

/** The form's values with the fields only Mission details has. */
export const detailsFormOf = values => ({
  ...missionFormOf(values),
  state: values.state ?? null,
  threatLevel: values.threatLevel,
  ownYear: values.ownYear,
  threatOverride: values.threatOverride,
  published: values.published === true,
  mapsFolderId: typeof values.mapsFolderId === "string" ? values.mapsFolderId : null
});

/**
 * Open Mission details for a mission, at a field (`DETAIL_FIELDS`).
 * @returns {Promise<boolean>}  true when changes were saved; false when cancelled or nothing changed
 */
export async function openMissionDetails(journalId, { field = "name", dialog = systemDialog.input } = {}) {
  const world = campaignWorld(),
    mission = world.missions.find(entry => entry.id === journalId);
  if (!mission) throw new Refusal(loc`That mission's journal is gone.`);
  const render = foundry.applications.handlebars.renderTemplate;
  let form = null;
  const answer = await dialog({
    window: { title: loc`Mission details: ${mission.name}` },
    rejectClose: false,
    content: await render(
      NEW_MISSION_TEMPLATE,
      missionDetailsContext(world, mission, { field, uid: foundry.utils.randomID(), folders: sceneFolders() })
    ),
    ok: {
      label: loc`Save`,
      callback: (event, button) => {
        form = detailsFormOf(formValues(button.form));
        return form;
      }
    },
    // Only a name is required; a season the world no longer has may stay as it was (an import).
    validate: values => (detailsFormOf(values).name ? null : loc`A mission needs a name.`),
    render: (event, app) => wireNewMission(app?.element ?? event?.target)
  });
  if (!answer || !form) return false;
  const changes = detailsChanges(mission.record, mission.name, form, {
    shownAgents: new Set((world.agents ?? []).map(agent => agent.id))
  });
  let saved = false;
  for (const step of detailsSteps(changes, missionState(mission.record), form.state)) {
    if (step === "state") {
      const moved = await setStateByHandAsked(journalId, mission, form.state);
      // A Planned again the GC called off leaves the edits unsaved too: they were made for the reset.
      if (!moved && form.state === "planned") return saved;
      saved = moved || saved;
      continue;
    }
    const result = await missionOp("updateMissionDetails", { journalId, changes });
    if (result?.cancelled) return saved;
    if (!result?.ok)
      throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
    saved = true;
  }
  // The maps folder is the maps workstream's operation; only a folder the GC changed is sent.
  const folderBefore = mission.record?.mapsFolderId ?? null,
    folderNow = form.mapsFolderId === null ? folderBefore : form.mapsFolderId || null;
  if (folderNow !== folderBefore) {
    // Another GC's folder change made while the dialog was open stands: this one is not sent over it.
    const fresh = campaignWorld().missions.find(entry => entry.id === journalId);
    if ((fresh?.record?.mapsFolderId ?? null) !== folderBefore)
      throw new Refusal(loc`${mission.name}'s maps folder was changed while the dialog was open. Open it again.`);
    const result = await missionOp("setMapsFolder", { journalId, folderId: folderNow });
    if (result?.cancelled) return saved;
    if (!result?.ok)
      throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
    saved = true;
  }
  return saved;
}

/**
 * Mark as filed, or make Planned again (plan 19.1). Back to Planned clears the results, so it is asked first while
 * no Undo note can be posted for it (the Play view's `postMissionUndo` is not on main yet; the operation already
 * returns `result.undo`).
 */
export async function setStateByHandAsked(
  journalId,
  mission,
  state,
  { world = campaignWorld, confirm = systemDialog.confirm, run = missionOp } = {}
) {
  // The rewards are on the agents, which the operation does not read: check the world as it is now, before asking
  // and again once the GC has answered, just before the request.
  const refuseIfOwing = () => {
    const now = world(),
      fresh = now.missions.find(entry => entry.id === journalId);
    // Fails closed: a mission gone, or rewards that could not be read, stop the reset.
    if (!fresh || fresh.deleted) throw new Refusal(loc`That mission's journal is gone.`);
    if (!Array.isArray(fresh.owing)) throw new Refusal(UNKNOWN_OWING);
    if (fresh.owing.length)
      throw new Refusal(
        owingLine(
          fresh.owing.map(id => callName(now.agents, id)),
          fresh.name
        )
      );
  };
  if (state === "planned") {
    refuseIfOwing();
    const sure = await confirm({
      window: { title: loc`Make ${mission.name} Planned again` },
      content: `<p>${esc(
        loc`Its results (story scenes played, rows marked, XP figures) are cleared; its plan stays. Agents keep everything they were paid.`
      )}</p>`,
      yes: { label: loc`Make it Planned` },
      rejectClose: false
    });
    if (!sure) return false;
    refuseIfOwing();
  }
  const result = await run("setStateByHand", { journalId, state });
  if (result?.cancelled) return false;
  if (!result?.ok) throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
  return true;
}
