/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The actions and dialogs of Prep's Objectives, Antagonists, Complications, and Notes and More mission tools
 * sections (docs/design/gc-console.md, 6.3). What the sections show is sections-view.mjs; every change is one of
 * the row operations of rows.mjs.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { GC_DATA } from "../../../../../rules/gc-tables.mjs";
import { activeQualities, qualityAddition } from "../../../../../rules/gc/campaign.mjs";
import { resolveDevice, SECURITY_DEVICES } from "../../../../../rules/gc/security.mjs";
import { gearRestrictionNames } from "../../../../../rules/gear-restrictions.mjs";
import { cancelButton, cancellable, freeCancel, holdUntilValid } from "../../../../dialog-kit.mjs";
import { rowKey } from "../../counts.mjs";
import { seasonQualityIds } from "../../seasons.mjs";
import { consoleDialog } from "../dialog.mjs";
import { addAntagonistDialog, addObjectiveDialog, antagonistArgs, objectiveForm, worldActor } from "./add-rows.mjs";
import { shownLine } from "./editor-view.mjs";
import { NAME_MAX, exposureKept } from "./rows.mjs";
import { runPlanOp } from "./run.mjs";
import { prepWorld } from "./world.mjs";

const T = GC_DATA.tables;
const esc = text => foundry.utils.escapeHTML(String(text ?? ""));
const newId = () => foundry.utils.randomID();
const signed = xp => (xp > 0 ? `+${xp}` : xp < 0 ? `−${Math.abs(xp)}` : "0");
const options = (rows, selected = "") =>
  rows
    .map(
      ([value, label, hint]) =>
        `<option value="${esc(value)}"${value === selected ? " selected" : ""}>${esc(label)}${
          hint ? ` (${esc(hint)})` : ""
        }</option>`
    )
    .join("");

/** A form dialog under the console's rule, with Cancel; resolves to its values or null. */
const formDialog = (title, content, ok, refusal = null) =>
  cancellable(spec => consoleDialog("input", spec), {
    window: { title },
    position: { width: 560 },
    rejectClose: false,
    content,
    ok: { label: ok },
    buttons: [cancelButton()],
    render: (event, dialog) => {
      const root = dialog?.element ?? event?.target;
      freeCancel(root);
      if (refusal) holdUntilValid(root, refusal);
    }
  });

/**
 * The Edit antagonist form, as markup: the row's own name, type, XP and whether it is a full special NPC; and, for a
 * row typed without one, the NPC actor to link it to (v18 19.2), from `npcChoices`.
 */
export function antagonistEditForm(row = {}, choices = []) {
  const link =
    row.uuid || !choices.length
      ? ""
      : `<label>${esc(loc`NPC actor`)} <select name="uuid"><option value="" selected>${esc(loc`None yet`)}</option>${choices
          .map(
            choice =>
              `<option value="${esc(choice.uuid)}">${esc(choice.name)}${choice.source ? ` (${esc(choice.source)})` : ""}</option>`
          )
          .join("")}</select></label>`;
  return `<div class="spycraft2-roll-options">
    <label>${esc(loc`Name`)} <input name="name" maxlength="${NAME_MAX}" value="${esc(row.name ?? "")}" data-sc2-first autofocus /></label>
    ${link}
    <label>${esc(loc`Type`)} <select name="type">${options(
      [
        ["standard", loc`Standard`],
        ["special", loc`Special`]
      ],
      row.type === "special" ? "special" : "standard"
    )}</select></label>
    <label>${esc(loc`XP (p.441)`)} <input type="number" name="xp" min="0" value="${Number(row.xp) || 0}" /></label>
    <label><input type="checkbox" name="full"${row.full ? " checked" : ""} /> ${esc(loc`Full special NPC (p.452)`)}</label>
  </div>`;
}

/** The Add complication form, as markup. `threatLevel` is the starting Power Rating of a security device. */
export function complicationForm({ threatLevel = 1, another = false } = {}) {
  const qualities = GC_DATA.campaignQualities
    .filter(quality => !quality.seasonOnly)
    .map(quality => [quality.id, quality.name, loc`${signed(quality.xp)} XP`]);
  return `<div class="spycraft2-roll-options">
    <p class="hint">${esc(loc`A complication changes the base XP only when it stands in the team's way; one that is bypassed is worth half (pp.435–439).`)}</p>
    <label>${esc(loc`Kind`)} <select name="kind" data-sc2-first autofocus>${options(
      [
        ["security", loc`Security device`, loc`Table 7.9`],
        ["quality", loc`Campaign quality`],
        ["gear", loc`Gear restriction`],
        ["exposure", loc`Exposure objective`, loc`Table 7.7`],
        ["timelimit", loc`Time limit`, loc`+50 XP`],
        ["bundle", loc`Mission bundle gear pick`],
        ["common", loc`Mission bundle common items`, loc`−1 XP each`],
        ["other", loc`Other`]
      ],
      "security"
    )}</select></label>
    <label data-when="kind=quality">${esc(loc`Campaign quality`)} <select name="quality">${options(qualities)}</select></label>
    <label data-when="kind=security">${esc(loc`Security device`)} <select name="security">${options(
      SECURITY_DEVICES.map(device => [device.id, device.name, loc`${device.kind}; XP ${device.xp}`])
    )}</select></label>
    <label data-when="kind=security">${esc(loc`Device Power Rating`)} <input type="number" name="pr" min="1" value="${Math.max(1, Number(threatLevel) || 1)}" /></label>
    <label data-when="kind=security">${esc(loc`Device XP if the table gives no plain formula`)} <input type="number" name="deviceXP" min="0" /></label>
    <label data-when="kind=gear">${esc(loc`Gear restriction`)} <select name="gear">${options(
      T.gearRestrictions.map(entry => [entry.id, entry.name, loc`${signed(entry.xp)} XP`])
    )}</select></label>
    <label data-when="kind=gear">${esc(loc`Allowed weapons or Mechanisms, one per line (list restrictions only, up to 12)`)} <textarea name="allowedNames" rows="4"></textarea></label>
    <label data-when="kind=exposure">${esc(loc`Exposure objective`)} <select name="exposure">${options(
      T.exposure.map(entry => [entry.id, entry.objective, loc`${entry.xpPrinted ?? signed(entry.xp)} XP`])
    )}</select></label>
    <label data-when="kind=bundle|other">${esc(loc`Name`)} <input name="name" maxlength="${NAME_MAX}" /></label>
    <label data-when="kind=bundle">${esc(loc`Bundle pick Caliber (−10 XP per Caliber)`)} <input type="number" name="caliber" min="1" max="5" value="1" /></label>
    <label data-when="kind=other">${esc(loc`XP`)} <input type="number" name="xp" value="0" /></label>
    <label data-when="kind=security|bundle|common">${esc(loc`How many`)} <input type="number" name="count" min="1" max="99" value="1" /></label>
    <label><input type="checkbox" name="another"${another ? " checked" : ""} /> ${esc(loc`Add another`)}</label>
  </div>`;
}

/**
 * What `addComplication` (rows.mjs) is told for the dialog's answers. The rules' own refusals are thrown here: a
 * campaign quality that cannot be scripted beside those in force, a device whose XP has to be entered by hand.
 * @param {object} input  the dialog's values
 * @param {{ record?: object, season?: object|null }} [mission]
 */
export function complicationArgs(input, { record = {}, season = null } = {}) {
  const count = Math.max(1, Math.trunc(Number(input.count)) || 1);
  switch (input.kind) {
    case "quality":
      qualityAddition(input.quality, {
        scope: "scripted",
        active: activeQualities(seasonQualityIds(season), record.qualities ?? [])
      });
      return { kind: "quality", quality: input.quality };
    case "security": {
      const device = resolveDevice(input.security, Number(input.pr));
      const typed = input.deviceXP === "" || input.deviceXP === null || input.deviceXP === undefined,
        xp = device.xp ?? (typed ? null : Math.max(0, Number(input.deviceXP)));
      if (!Number.isFinite(xp))
        throw new Refusal(loc`${device.name}: its XP is printed as “${device.xpPrinted}”; enter the XP by hand.`);
      return {
        kind: "security",
        id: device.id,
        name: loc`${device.name} (PR ${device.powerRating})`,
        pr: device.powerRating,
        xp,
        count
      };
    }
    case "gear": {
      const row = T.gearRestrictions.find(entry => entry.id === input.gear);
      if (!row) throw new Refusal(loc`Choose a gear restriction.`);
      return {
        kind: "gear",
        id: row.id,
        ...(row.data?.allowed ? { names: gearRestrictionNames(input.allowedNames, row.data.allowed) } : {})
      };
    }
    case "exposure":
      if (!T.exposure.some(entry => entry.id === input.exposure)) throw new Refusal(loc`Choose an exposure objective.`);
      // Checked here too, so the dialog stays open with the reason (addComplication refuses it all the same).
      if (exposureKept(record, input.exposure))
        throw new Refusal(loc`That exposure objective already has a result in play: it stays as it is.`);
      return { kind: "exposure", id: input.exposure };
    case "timelimit":
      if (record.timeLimit) throw new Refusal(loc`This mission already has a time limit.`);
      return { kind: "timelimit" };
    case "bundle":
      return { kind: "bundle", name: String(input.name ?? "").trim(), caliber: Number(input.caliber), count };
    case "common":
      return { kind: "common", count };
    default:
      if (!String(input.name ?? "").trim()) throw new Refusal(loc`Name the complication.`);
      return { kind: "other", name: input.name, xp: Number.isFinite(Number(input.xp)) ? Number(input.xp) : 0 };
  }
}

/** The reason the Add complication dialog stays open, or "": read against the mission as it is at each check. */
const complicationRefusal = missionId => values => {
  const now = prepWorld(missionId);
  if (!now) return loc`That mission's journal is gone.`;
  try {
    // A scripted quality is checked against the qualities the mission's XP reads (those in force while in play).
    complicationArgs(values, { record: now.record, season: now.xpSeason ?? now.season });
    return "";
  } catch (error) {
    if (error instanceof Refusal) return error.message;
    throw error;
  }
};

async function addComplicationDialog(missionId, another = false) {
  const found = prepWorld(missionId);
  if (!found) throw new Refusal(loc`That mission's journal is gone.`);
  const input = await formDialog(
    loc`Add complication`,
    complicationForm({ threatLevel: found.world.threatLevel ?? 1, another }),
    loc`Add complication`,
    complicationRefusal(missionId)
  );
  if (!input) return null;
  // Checked again against the mission and qualities as they are now: another GC may have changed them meanwhile.
  const now = prepWorld(missionId);
  if (!now) throw new Refusal(loc`That mission's journal is gone.`);
  const added = await runPlanOp("addComplication", {
    journalId: missionId,
    key: newId(),
    ...complicationArgs(input, { record: now.record, season: now.xpSeason ?? now.season })
  });
  if (!input.another) return added;
  if (added) ui.notifications.info(loc`Complication added.`);
  return (await addComplicationDialog(missionId, true)) ?? added;
}

/**
 * An Edit dialog's Save: only the fields the GC changed from what the dialog opened with are written, so a field
 * another GC changed meanwhile keeps that change.
 */
async function saveChanges(op, missionId, args, opened, values) {
  const changes = changedFields(opened, values);
  if (!Object.keys(changes).length) return null;
  return runPlanOp(op, { journalId: missionId, ...args, changes });
}

/**
 * The fields of an Edit dialog's values that differ from those it opened with. `opened` holds the values as the
 * form drew them (a missing XP drawn as 0, a missing type as standard), so an untouched field is never sent.
 */
export function changedFields(opened, values) {
  return Object.fromEntries(
    Object.entries(values).filter(([field, value]) =>
      typeof value === "boolean" ? value !== !!opened[field] : String(value) !== String(opened[field] ?? "")
    )
  );
}

/** What this window remembers of the last row removed, for its Undo line. */
const kept = app => (app._prepRows ??= { removed: null });
export const removedRow = app => kept(app).removed;
const rowOf = (missionId, list, key) =>
  (prepWorld(missionId)?.record[list] ?? []).find(entry => rowKey(entry) === key) ?? null;
/** After a dialog, the keyboard returns to the section's Add button or the row's Edit button. */
const open = (app, section) => ((app._prep ??= { open: {}, menu: null, removed: null }).open[section] = true);

/** The sections' part of the Prep view. Its actions are written as a literal: the template test reads their names. */
export const SECTIONS = {
  actions: {
    async prepAddObjective(event, target, app) {
      open(app, "objectives");
      await addObjectiveDialog({ missionId: app.missionId });
    },
    async prepEditObjective(event, target, app) {
      // The mission this was opened on: the GC may pick another while the dialog is open.
      const missionId = app.missionId,
        row = rowOf(missionId, "objectives", target.dataset.key);
      if (!row) throw new Refusal(loc`That objective is no longer in the mission.`);
      const input = await formDialog(
        loc`Edit ${row.name}`,
        objectiveForm({ values: row }),
        loc`Save objective`,
        values => (String(values.name ?? "").trim() ? "" : loc`Name the objective.`)
      );
      if (!input) return;
      const drawn = {
        name: String(row.name ?? "").trim(),
        grade: Number(row.grade) || 1,
        critical: !!row.critical,
        secondary: !!row.secondary
      };
      await saveChanges("updateObjective", missionId, { id: target.dataset.key }, drawn, {
        name: String(input.name ?? "").trim(),
        grade: Number(input.grade),
        critical: !!input.critical,
        secondary: !!input.secondary
      });
    },
    async prepAddAntagonist(event, target, app) {
      open(app, "antagonists");
      await addAntagonistDialog({ missionId: app.missionId });
    },
    async prepEditAntagonist(event, target, app) {
      // The mission this was opened on: the GC may pick another while the dialog is open.
      const missionId = app.missionId,
        row = rowOf(missionId, "antagonists", target.dataset.key);
      if (!row) throw new Refusal(loc`That NPC is no longer among the mission's antagonists.`);
      // A row typed with no NPC actor can be linked to one here; Place on map… then works.
      const choices = row.uuid ? [] : await (await import("../../../add-npc.mjs")).npcChoices();
      const input = await formDialog(
        loc`Edit ${row.name}`,
        antagonistEditForm(row, choices),
        loc`Save antagonist`,
        values =>
          !String(values.name ?? "").trim()
            ? loc`Name the antagonist.`
            : values.full && values.type !== "special"
              ? loc`A full NPC is a special one: set Type to Special first.`
              : ""
      );
      if (!input) return;
      const drawn = {
        name: String(row.name ?? "").trim(),
        type: row.type === "special" ? "special" : "standard",
        xp: Number(row.xp) || 0,
        full: !!row.full
      };
      const values = {
        name: String(input.name ?? "").trim(),
        type: input.type,
        xp: Number(input.xp),
        full: !!input.full
      };
      if (input.uuid) {
        const { uuid, typeKey, actorName } = antagonistArgs(input, await worldActor(input.uuid));
        Object.assign(values, { uuid, typeKey, actorName });
      }
      await saveChanges("updateAntagonist", missionId, { id: target.dataset.key }, drawn, values);
    },
    async prepAddComplication(event, target, app) {
      open(app, "complications");
      await addComplicationDialog(app.missionId);
    },
    /** An "other" complication's name and XP; the other kinds are removed and added again. */
    async prepEditComplication(event, target, app) {
      // The mission this was opened on: the GC may pick another while the dialog is open.
      const missionId = app.missionId,
        row = rowOf(missionId, "otherComplications", target.dataset.key);
      if (!row) throw new Refusal(loc`That complication is no longer in the mission.`);
      const input = await formDialog(
        loc`Edit ${row.name}`,
        `<div class="spycraft2-roll-options">
          <label>${esc(loc`Name`)} <input name="name" maxlength="${NAME_MAX}" value="${esc(row.name ?? "")}" data-sc2-first autofocus /></label>
          <label>${esc(loc`XP`)} <input type="number" name="xp" value="${Number(row.xp) || 0}" /></label></div>`,
        loc`Save complication`,
        values => (String(values.name ?? "").trim() ? "" : loc`Name the complication.`)
      );
      if (!input) return;
      const drawn = { name: String(row.name ?? "").trim(), xp: Number(row.xp) || 0 };
      await saveChanges("updateComplication", missionId, { key: target.dataset.key }, drawn, {
        name: String(input.name ?? "").trim(),
        xp: Number(input.xp)
      });
    },
    /** A removed row leaves a line with Undo in its section. */
    async prepRemoveRow(event, target, app) {
      const { list, key, name } = target.dataset,
        // Captured before the write: the GC may pick another mission while the lead GC answers.
        missionId = app.missionId;
      const removed = await runPlanOp("removeRow", { journalId: missionId, list, key });
      // A change the lead GC found already made answers with no result: then there is nothing to undo from here.
      if (!removed?.row) return;
      kept(app).removed = { missionId, ...removed, name: name || loc`the row` };
      app.focusAfter?.('[data-action="prepUndoRow"]');
      app.announce(loc`Removed ${name || loc`the row`}.`);
    },
    async prepUndoRow(event, target, app) {
      const removed = kept(app).removed;
      if (!removed) return;
      // Cleared first, so a redraw during the write shows no stale Undo; a refused Undo gets its line back, unless
      // another removal took its place meanwhile.
      kept(app).removed = null;
      try {
        // A campaign quality put back is checked as adding it would be, against the mission as it is now.
        if (removed.list === "qualities") {
          const now = prepWorld(removed.missionId);
          if (!now) throw new Refusal(loc`That mission's journal is gone.`);
          complicationArgs(
            { kind: "quality", quality: removed.row?.id },
            { record: now.record, season: now.xpSeason ?? now.season }
          );
        }
        await runPlanOp("restoreRow", {
          journalId: removed.missionId,
          list: removed.list,
          row: removed.row,
          at: removed.at,
          listings: removed.listings,
          listingAt: removed.listingAt
        });
      } catch (error) {
        kept(app).removed ??= removed;
        throw error;
      }
    },
    /** The GC notes page of the mission's journal: made on first use (GCs only), then opened. */
    async prepGcNotes(event, target, app) {
      const journal = game.journal.get(app.missionId);
      if (!journal) throw new Refusal(loc`That mission's journal is gone.`);
      let page = journal.pages.find(entry => entry.getFlag?.("spycraft2", "gcNotes") === true);
      if (!page)
        [page] = await journal.createEmbeddedDocuments("JournalEntryPage", [
          {
            name: loc`GC notes`,
            type: "text",
            ownership: { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE },
            flags: { spycraft2: { gcNotes: true } }
          }
        ]);
      // Kept private by default: if a GC has since shown it to players, say so before more notes are typed there.
      const line = shownLine([page]);
      if (line)
        ui.notifications.warn(loc`These GC notes are not private: ${line}. Hide the page before writing secrets.`);
      await journal.sheet.render(true, { pageId: page.id });
    }
  }
};
