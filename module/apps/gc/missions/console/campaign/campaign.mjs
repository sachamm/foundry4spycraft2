/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Campaign view of the new GC Console (docs/design/gc-console.md 6.1, 6.2): registers the view with the shell,
 * draws the missions and seasons from campaign-view.mjs, and wires New mission, the row menu, Duplicate, Delete…,
 * Restore and the planned order.
 *
 * Actions other views may press (I.md): `newMission`; `openMission` and `missionMenu` with `data-key="<journal id>"`
 * (`data-from="prep"` leaves out "Open in Prep" and adds "Edit details…"); `editDetails` with `data-key` and an
 * optional `data-field`.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { systemDialog } from "../../../../dialog-theme.mjs";
import { campaignQuality } from "../../../../../rules/gc/campaign.mjs";
import { getSceneState } from "../../../state.mjs";
import { isWorldMissionJournal, missionInPlay, missionRecordOf } from "../../access.mjs";
import { duplicateMission } from "../../copies-world.mjs";
import { buildMissionExport, missionExportFilename, missionFileSummary } from "../../export-import.mjs";
import { missionOp, registerMissionOp } from "../../ops.mjs";
import { missionState } from "../../record.mjs";
import { seasonInForce } from "../../seasons.mjs";
import { NO_REDRAW, consoleAction, consoleFact, registerConsoleFact, registerConsoleView } from "../registry.mjs";
import { CAMPAIGN_OPS } from "./campaign-ops.mjs";
import {
  campaignChoices,
  campaignMissions,
  deleteRefusal,
  droppedActorUuid,
  journalOpenPage,
  seasonRows,
  shownStartRow
} from "./campaign-view.mjs";
import { createMission, ensureDeletedFolder, importMission as importMissionDoc } from "./create.mjs";
import { openMissionDetails } from "./mission-details-dialog.mjs";
import { askExportState, askImportState } from "./mission-file-dialog.mjs";
import { askNewMission } from "./new-mission-dialog.mjs";
import { lastTeam, newMissionCollides, placingWarning } from "./new-mission.mjs";
import { openRowMenu } from "./row-menu.mjs";
import { deleteSeason, openSeasonDialog, switchSeason } from "./season-dialog.mjs";
import { seasonMenu } from "./season-form.mjs";
import { campaignWorld, journalUpdateRedraws, missionsRootFolder } from "./world.mjs";
import { agentRows } from "./agents-view.mjs";
import { caliberRoseNow } from "./caliber.mjs";
import { raiseCaliber } from "./caliber-dialog.mjs";
import { unfileForCopy } from "./copy-maps.mjs";
import { postCampaignUndo } from "./campaign-undo.mjs";
import * as organizationTools from "../../../organizations.mjs";
import { openPlayedOrder } from "./played-order-dialog.mjs";

export const CAMPAIGN_TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/campaign/campaign.hbs";

/** The GC's choices in this view (filters, sort, what is unfolded); kept while the page is open. */
let choices = campaignChoices();
const choose = change => (choices = campaignChoices({ ...choices, ...change }));

const listOf = world =>
  campaignMissions({
    missions: world.missions,
    seasons: world.seasons,
    settingId: world.settingId,
    choices,
    guide: consoleFact("guide", null)?.shown === true,
    canUndoFile: !!consoleAction("undoFile")
  });

/**
 * Run a named operation; a refusal or a failure becomes the notice the shell shows. Null when the GC cancelled the
 * write path's own "the lead GC did not answer" question: nothing was done and there is nothing to say.
 */
async function run(name, args) {
  const result = await missionOp(name, args);
  if (result?.cancelled) return null;
  if (!result?.ok) throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
  return result;
}

function prepare(shell) {
  const world = campaignWorld({ prepMissionId: shell.missionId }),
    list = listOf(world),
    inForce = seasonInForce(world.seasons, world.campaign),
    primary = shell.primary ?? null,
    firstId = shell.missions?.find(mission => mission.state === "planned")?.id ?? null,
    first = shownStartRow(list, firstId),
    playing = shell.setting === "active" || shell.setting === "ended";
  const seasonList = seasonRows({
    seasons: world.seasons,
    campaign: world.campaign,
    missions: world.missions,
    qualityName: id => campaignQuality(id)?.name ?? ""
  });
  const agents = agentRows(world),
    organizations = world.organizations ?? [];
  return {
    list,
    seasonList,
    agents,
    organizations,
    // The first Planned mission's Start, while nothing is in play; filled when the shell says so (plan 8).
    start:
      first && !playing
        ? {
            id: first.id,
            label: loc`Start ${first.label}…`,
            filled: primary?.action === "startMission" && primary.missionId === first.id
          }
        : null,
    newFilled: primary?.action === "newMission",
    open: {
      missions: choices.missions,
      seasons: choices.seasons,
      agents: choices.agents,
      organizations: choices.organizations
    },
    t: {
      missions: loc`Missions (${list.total})`,
      inForce: inForce ? loc`season in force: ${inForce.name}` : "",
      newMission: loc`New mission…`,
      newMissionHint: loc`Plan a mission: its name, season, date, Caliber and team`,
      importMission: loc`Import…`,
      importMissionHint: loc`Import an exported mission JSON file (with or without its state)`,
      empty: loc`No missions yet. A mission holds one operation's plan: its story scenes, maps, objectives and NPCs.`,
      noMatch: loc`No missions match these filters.`,
      clearFilters: loc`Clear filters`,
      seasonFilter: loc`Show missions of one season`,
      decadeFilter: loc`Show missions of one decade`,
      sortLabel: loc`Order of the list`,
      restore: loc`Restore`,
      undated: loc`undated`,
      menu: loc`Menu`,
      previous: loc`Previous page`,
      next: loc`Next page`,
      seasons: loc`Seasons (${seasonList.length})`,
      seasonsGrid: loc`Seasons`,
      newSeason: loc`New season…`,
      newSeasonHint: loc`A run of linked missions that share season qualities`,
      editSeason: loc`edit`,
      playedOrder: loc`Played order and dates…`,
      playedOrderHint: loc`Order and date the missions filed before this console`,
      agents: loc`Agents (${agents.total})`,
      agentsGrid: loc`Agents`,
      nextTeam: agents.nextCount ? loc`next team first` : "",
      noAgents: loc`No agents yet. Players make their characters; each one shows here.`,
      openAgent: loc`open sheet`,
      noPlayer: loc`no player`,
      injuriesHint: loc`Critical injuries not yet marked healed; the sheet lists them`,
      dropNpcHint: loc`Drop an NPC from the Actors sidebar on an organization to link it`,
      organizations: loc`Organizations (${organizations.length})`,
      addOrganization: loc`Add organization…`,
      addOrganizationHint: loc`An agency, a rival or a criminal network, with its ratings`,
      noOrganizations: loc`No organizations yet.`,
      theAgency: loc`the agency`,
      ratings: loc`ratings`,
      postSummary: loc`Post summary`,
      postSummaryHint: loc`Posts the organization's summary to chat`,
      edit: loc`Edit`,
      remove: loc`Remove`,
      unlink: loc`unlink`
    }
  };
}

const journalOf = id => {
  const journal = game.journal?.get(id);
  if (!journal) throw new Refusal(loc`That mission's journal is gone.`);
  return journal;
};
const rowOf = id => {
  const world = campaignWorld(),
    row = listOf(world).index[id];
  if (!row) throw new Refusal(loc`That mission's journal is gone.`);
  return { row, world };
};

async function openJournal(id) {
  const journal = journalOf(id),
    pageId = journalOpenPage(missionRecordOf(journal), [...journal.pages]);
  await journal.sheet.render(true, pageId ? { pageId } : {});
}

/** Download a mission's record and pages as JSON, with its state or, when the GC leaves that out, its plan alone. */
async function exportMissionFile(id, app) {
  const { name } = journalOf(id),
    record = missionRecordOf(journalOf(id)),
    includeState = await askExportState({ name, state: missionState(record), legacy: record?.legacy === true });
  if (includeState === null) return;
  // Read after the question: the mission may have moved on while it was open.
  const journal = journalOf(id),
    inPlay = missionInPlay(),
    isLive = inPlay?.id === id,
    payload = buildMissionExport(journal, {
      activeRecord: missionRecordOf(journal),
      sceneState: isLive ? getSceneState() : null,
      includeState
    }),
    json = JSON.stringify(payload, null, 2),
    filename = missionExportFilename(journal.name);
  if (typeof foundry?.utils?.saveDataToFile === "function") {
    foundry.utils.saveDataToFile(json, "application/json", filename);
  } else {
    const blob = new Blob([json], { type: "application/json" }),
      url = URL.createObjectURL(blob),
      link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const text = loc`Exported ${journal.name} to ${filename}.`;
  globalThis.ui?.notifications?.info?.(text);
  app?.announce?.(text);
}

/** Ask for an exported mission's JSON file; null when the GC picks none. */
function pickMissionFile() {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.addEventListener("change", () => resolve(input.files?.[0] ?? null), { once: true });
    input.addEventListener("cancel", () => resolve(null), { once: true });
    input.click();
  });
}

/** The maps workstream shows the folder, opened, in the Scenes directory. */
async function openMapsFolder(id) {
  if (!(await (await import("../../maps.mjs")).openMapsFolder(id)))
    throw new Refusal(loc`This mission's maps folder is gone. Pick another in Mission details.`);
}

/** Duplicate (plan 4.1): a Filed mission asks which copy first. */
async function duplicate(id, app) {
  const { row } = rowOf(id);
  let mode = "asIs",
    unfile = null;
  if (row.state === "filed") {
    const maps = await import("../../maps.mjs");
    // The maps workstream offers to bring the filed mission's maps folder out of Filed for the copy.
    const offer = maps.unfileMapsFor(id);
    const answer = await systemDialog.input({
      window: { title: loc`Duplicate ${row.name}` },
      rejectClose: false,
      content: `<div class="spycraft2-roll-options"><label><input type="radio" name="mode" value="runAgain" checked data-sc2-first> ${esc(
        loc`Run it again now: the season in force, undated, no own year, the last mission's team`
      )}</label><label><input type="radio" name="mode" value="exact"> ${esc(
        loc`Exact copy: its plan as it was, with its planned date`
      )}</label>${
        offer.offered
          ? `<label><input type="checkbox" name="unfileMaps"${offer.ticked ? " checked" : ""}> ${esc(offer.label)}</label>`
          : ""
      }</div>`,
      ok: { label: loc`Duplicate` }
    });
    if (!answer) return;
    mode = answer.mode === "exact" ? "exact" : "runAgain";
    if (offer.offered && answer.unfileMaps === true) unfile = { maps, folderId: offer.folderId };
  }
  // Read after the question: the season in force or the last team may have changed while it was open.
  const world = campaignWorld(),
    journal = journalOf(id);
  const copy = await duplicateMission(journal, {
    mode,
    seasonId: world.campaign?.seasonId ?? null,
    lastTeam: lastTeam(world)
  });
  if (!copy) return;
  if (unfile) {
    // The copy owns the folder once it is out of Filed; the source keeps its map links.
    const warning = await unfileForCopy(unfile.maps, missionOp, { sourceId: id, folderId: unfile.folderId, copy });
    if (warning) ui.notifications?.warn(warning);
  }
  app.announce(loc`${copy.name} was made.`);
}

async function deleteMission(id, app) {
  const { row } = rowOf(id),
    refusal = deleteRefusal(row);
  if (refusal) throw new Refusal(refusal);
  const sure = await systemDialog.confirm({
    window: { title: loc`Delete ${row.name}` },
    content: `<p>${esc(
      loc`${row.name}'s journal moves to the Deleted missions folder. Undo in chat, or Restore in the Deleted group, brings it back. Its maps are kept.`
    )}</p>`,
    yes: { label: loc`Delete` },
    rejectClose: false
  });
  if (!sure) return;
  const folder = await ensureDeletedFolder();
  const done = await run("deleteMission", { journalId: id, folderId: folder.id });
  if (!done) return;
  await postCampaignUndo(done.result?.undo);
  choose({ deleted: true });
  if (app.missionId === id) app.missionId = null;
  app.announce(loc`${row.name} moved to Deleted missions.`);
}

async function restore(id, app) {
  const { row } = rowOf(id);
  if (!(await run("restoreMission", { journalId: id, folderId: missionsRootFolder()?.id ?? null }))) return;
  app.announce(loc`${row.name} was restored.`);
}

async function reorder(id, to, app) {
  const result = (await run("reorderMissions", { id, to }))?.result;
  // `result` is null when the lead repaired an interrupted write: the place is then read from the redraw.
  if (result?.place && result.of) app?.announce?.(loc`Now ${result.place} of ${result.of} in planned order.`);
}

/** The filters and the folded groups are choices, not actions: they redraw the view themselves. */
function onRender(element, context, app) {
  if (!element) return;
  for (const select of element.querySelectorAll("select[data-campaign-choice]"))
    select.addEventListener("change", () => {
      choose({ [select.dataset.campaignChoice]: select.value, page: 0 });
      app.render();
    });
  // A mission row dragged to the hotbar carries its journal id (the maps workstream makes the macro).
  for (const row of element.querySelectorAll(".gc-mission-row[data-state]:not([data-deleted])")) {
    row.draggable = true;
    row.addEventListener("dragstart", event =>
      event.dataTransfer?.setData(
        "text/plain",
        JSON.stringify({ type: "spycraft2.mission", id: row.dataset.key, name: row.dataset.name })
      )
    );
  }
  // An NPC dropped on an organization is linked to it: one drop, no dialog (plan 19.3).
  for (const item of element.querySelectorAll("[data-organization]")) {
    item.addEventListener("dragover", event => {
      if (![...(event.dataTransfer?.types ?? [])].includes("text/plain")) return;
      event.preventDefault();
      item.classList.add("gc-drop-target");
    });
    item.addEventListener("dragleave", event => {
      if (!item.contains(event.relatedTarget)) item.classList.remove("gc-drop-target");
    });
    item.addEventListener("drop", async event => {
      item.classList.remove("gc-drop-target");
      const uuid = droppedActorUuid(event.dataTransfer?.getData("text/plain"));
      if (!uuid) return;
      event.preventDefault();
      event.stopPropagation();
      try {
        const actor = await fromUuid(uuid);
        await organizationTools.linkOrganizationNpc(item.dataset.organization, actor);
      } catch (error) {
        ui.notifications?.warn(error.message);
      }
      app.render();
    });
  }
  for (const group of element.querySelectorAll("details[data-campaign-group]"))
    group.addEventListener("toggle", () => {
      const key = group.dataset.campaignGroup;
      if (choices[key] === group.open) return;
      choose({ [key]: group.open });
      app.render();
    });
}

const find = () => [
  { label: loc`New mission…`, words: loc`create plan operation`, view: "campaign", action: "newMission" }
];

/**
 * Another GC, or the Journal sidebar, can add, move, rename or remove a mission's journal. None of that changes a
 * setting, so an open console showing Campaign is redrawn here, shortly after, and not in the middle of an action.
 */
let redrawTimer = null;
function redrawCampaignSoon() {
  if (redrawTimer || !game.user?.isGM) return;
  redrawTimer = setTimeout(function redraw() {
    const open = [...new Set([globalThis.ui?.gc, globalThis.ui?.gc?.popout])].filter(
      app => app?.rendered && app.element?.querySelector?.(".gc-campaign-missions")
    );
    if (open.some(app => app.busy)) {
      redrawTimer = setTimeout(redraw, 200);
      return;
    }
    redrawTimer = null;
    // The sidebar's console comes first when it shows the list, and `AbstractSidebarTab#render` redraws its open popout.
    open[0]?.render();
  }, 150);
}
function watchMissionJournals() {
  Hooks.on("createJournalEntry", journal => isWorldMissionJournal(journal) && redrawCampaignSoon());
  // A journal whose mission flag was just cleared no longer reads as a mission, but its row is still drawn.
  Hooks.on("updateJournalEntry", (journal, changed) => journalUpdateRedraws(journal, changed) && redrawCampaignSoon());
  // A journal that has left the world can no longer be asked what it was; the redraw is cheap.
  Hooks.on("deleteJournalEntry", journal => !journal?.pack && redrawCampaignSoon());
  // A Filed row counts who has still to settle, and Agents shows each agent's level and standing.
  // Agents redraw on any change; an NPC only when renamed (its label shows under Organizations).
  Hooks.on(
    "updateActor",
    (actor, changed) => (actor?.type === "agent" || changed?.name !== undefined) && !actor?.pack && redrawCampaignSoon()
  );
  for (const hook of ["createActor", "deleteActor"]) Hooks.on(hook, actor => !actor?.pack && redrawCampaignSoon());
  // Organizations live in a world setting.
  Hooks.on("updateSetting", setting => setting?.key === "spycraft2.organizations" && redrawCampaignSoon());
  // A row counts its written pages.
  for (const hook of ["createJournalEntryPage", "updateJournalEntryPage", "deleteJournalEntryPage"])
    Hooks.on(hook, page => isWorldMissionJournal(page?.parent) && redrawCampaignSoon());
  // Any journal folder can be moved into or out of Deleted missions, taking its missions with it.
  for (const hook of ["createFolder", "updateFolder", "deleteFolder"])
    Hooks.on(hook, folder => folder?.type === "JournalEntry" && !folder.pack && redrawCampaignSoon());
}

/** Register the Campaign view and its operations. Called once in `init`. */
export function registerCampaignView() {
  watchMissionJournals();
  // The Next story scene dialog says "Caliber rose to III" after a raise in the story scene being played (M).
  registerConsoleFact("caliberRose", () => caliberRoseNow(campaignWorld()));
  for (const [name, definition] of Object.entries(CAMPAIGN_OPS)) registerMissionOp(name, definition);
  registerConsoleView("campaign", {
    template: CAMPAIGN_TEMPLATE,
    prepare,
    onRender,
    find,
    actions: {
      async newMission(event, target, app) {
        const world = campaignWorld({ prepMissionId: app.missionId }),
          form = await askNewMission(world);
        if (!form) return;
        // The world may have moved while the dialog was open (another GC's mission, a new code).
        const journal = await createMission(form, campaignWorld({ prepMissionId: app.missionId }));
        // Foundry answers a create that a module stopped with nothing.
        if (!journal) throw new Refusal(loc`The mission was not made: something on this world stopped its journal.`);
        // Another GC may have made one in the same moment: the lead gives this one a code and a place of its own.
        if (newMissionCollides(journal, campaignWorld().missions)) {
          // The journal is made either way: a placing that was cancelled or failed leaves it with a shared code or
          // place, so say so and open it anyway; the row's Edit details… and the planned order put it right.
          const placed = await run("placeNewMission", { journalId: journal.id }).catch(error => ({ error }));
          const warning = placingWarning(journal.name, placed);
          if (warning) globalThis.ui?.notifications?.warn(warning);
        }
        await app.showView("prep", { missionId: journal.id });
      },
      async importMission(event, target, app) {
        const file = await pickMissionFile();
        if (!file) return;
        const text = await file.text(),
          includeState = await askImportState({
            ...missionFileSummary(text),
            inPlay: missionInPlay()?.record.name ?? null
          });
        if (includeState === null) return;
        const journal = await importMissionDoc(text, campaignWorld({ prepMissionId: app.missionId }), { includeState });
        if (!journal) throw new Refusal(loc`The mission could not be imported.`);
        if (missionInPlay()?.id !== journal.id && newMissionCollides(journal, campaignWorld().missions)) {
          const placed = await run("placeNewMission", { journalId: journal.id }).catch(error => ({ error }));
          const warning = placingWarning(journal.name, placed);
          if (warning) globalThis.ui?.notifications?.warn(warning);
        }
        const notice = loc`Imported ${journal.name}.`;
        globalThis.ui?.notifications?.info?.(notice);
        app.announce(notice);
        await app.showView("prep", { missionId: journal.id });
      },
      openMission(event, target, app) {
        if (rowOf(target.dataset.key).row?.deleted)
          throw new Refusal(loc`That mission is in Deleted missions. Restore it to open it.`);
        return app.showView("prep", { missionId: target.dataset.key });
      },
      async missionMenu(event, target, app) {
        const id = target.dataset.key,
          { row } = rowOf(id),
          fromPrep = target.dataset.from === "prep",
          details = row.menu.filter(item => item.id === "details"),
          items = fromPrep
            ? [...details, ...row.menu.filter(item => !["open", "details"].includes(item.id))]
            : row.menu;
        const choice = await openRowMenu(target, items, { label: loc`${row.name}: menu` });
        if (!choice) return NO_REDRAW;
        await app.runAction(
          () => {
            const pass = (name, dataset) => {
              const handler = consoleAction(name);
              if (!handler) throw new Refusal(loc`That tool is not in this build yet.`);
              return handler.call(app, event, { dataset }, app);
            };
            if (choice === "open") {
              // Another GC may have deleted it while the menu was open.
              if (rowOf(id).row?.deleted)
                throw new Refusal(loc`That mission is in Deleted missions. Restore it to open it.`);
              return app.showView("prep", { missionId: id });
            }
            if (choice === "details") return pass("editDetails", { key: id });
            if (choice === "start") return pass("startMission", { key: id, missionId: id });
            if (choice === "undoFile") return pass("undoFile", { key: id, missionId: id });
            if (choice === "duplicate") return duplicate(id, app);
            if (choice === "export") return exportMissionFile(id, app);
            if (choice === "journal") return openJournal(id);
            if (choice === "maps") return openMapsFolder(id);
            if (choice === "top") return reorder(id, 0, app);
            if (choice === "delete") return deleteMission(id, app);
            if (choice === "restore") return restore(id, app);
            return null;
          },
          event,
          target,
          { detached: true, exclusive: true }
        );
        return NO_REDRAW;
      },
      restoreMission(event, target, app) {
        return restore(target.dataset.key, app);
      },
      /** Alt+Up/Down in the planned list (the shell's list keys call it with where the row goes). */
      async reorderMission(event, row, app, move = {}) {
        const id = move.key ?? row?.dataset?.key;
        if (id && Number.isSafeInteger(move.to)) await reorder(id, move.to, app);
      },
      morePlanned() {
        choose({ allPlanned: true });
      },
      clearMissionFilters() {
        choose({ season: "", decade: null, page: 0 });
      },
      missionsPage(event, target) {
        choose({ page: Number.parseInt(target.dataset.page, 10) || 0 });
      },
      async newSeason(event, target, app) {
        if (await openSeasonDialog()) app.announce(loc`The season was made.`);
      },
      editSeason(event, target) {
        return openSeasonDialog(target.dataset.key);
      },
      /** Switch…: `data-key` is the season to put in force (also pressed from Prep's header). */
      switchSeason(event, target) {
        return switchSeason(target.dataset.key);
      },
      async seasonMenu(event, target, app) {
        const id = target.dataset.key,
          world = campaignWorld(),
          row = seasonRows(world).find(entry => entry.id === id);
        if (!row) throw new Refusal(loc`That season is no longer in this world.`);
        const choice = await openRowMenu(target, seasonMenu(row), { label: loc`${row.name}: menu` });
        if (!choice) return NO_REDRAW;
        await app.runAction(
          () => {
            if (choice === "edit") return openSeasonDialog(id);
            if (choice === "switch") return switchSeason(id);
            if (choice === "delete") return deleteSeason(id);
            return null;
          },
          event,
          target,
          { detached: true, exclusive: true }
        );
        return NO_REDRAW;
      },
      /** Played order and dates… (6.1): the old filed missions, ordered and dated in one dialog. */
      async playedOrder(event, target, app) {
        if (await openPlayedOrder(campaignWorld())) app.announce(loc`The played order was saved.`);
      },
      /** An agent row: its sheet. */
      openAgent(event, target) {
        const actor = game.actors?.get(target.dataset.key);
        if (!actor) throw new Refusal(loc`That agent is gone.`);
        return actor.sheet.render(true);
      },
      async addOrganization() {
        return organizationTools.editOrganization();
      },
      async editOrganization(event, target) {
        return organizationTools.editOrganization(target.dataset.key);
      },
      async organizationCard(event, target) {
        return organizationTools.organizationCard(target.dataset.key);
      },
      async removeOrganization(event, target) {
        return organizationTools.removeOrganization(target.dataset.key);
      },
      async unlinkOrganizationNpc(event, target) {
        return organizationTools.unlinkOrganizationNpc(target.dataset.key, target.dataset.uuid);
      },
      async openOrganizationNpc(event, target) {
        const actor = await fromUuid(target.dataset.uuid);
        if (!actor) throw new Refusal(loc`That NPC is gone.`);
        return actor.sheet.render(true);
      },
      /**
       * Raise the Caliber… (6.2): `data-key` is the mission's journal id (Prep's button passes it). The mission in play
       * goes through today's raise (GC dice, the team's reserves, the Undo note); another mission's Caliber is set.
       */
      raiseCaliber(event, target) {
        return raiseCaliber(target.dataset.key, campaignWorld());
      },
      /** Mission details, at a field when the button names one; settles when the dialog closes. */
      editDetails(event, target) {
        return openMissionDetails(target.dataset.key, { field: target.dataset.field });
      }
    }
  });
}
