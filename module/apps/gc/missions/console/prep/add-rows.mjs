/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The two dialogs the story scene editor opens to add a row to the mission (docs/design/gc-console.md, 6.4):
 * Add objective and Add antagonist. Each adds the row and lists it in the story scene it was opened from, in one
 * operation (rows.mjs). Add antagonist places nothing on a map.
 */
import { loc } from "../../../../../i18n.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { GC_DATA } from "../../../../../rules/gc-tables.mjs";
import { cancelButton, cancellable, freeCancel, holdUntilValid } from "../../../../dialog-kit.mjs";
import { consoleDialog } from "../dialog.mjs";
import { NAME_MAX } from "./rows.mjs";
import { runPlanOp } from "./run.mjs";

const esc = text => foundry.utils.escapeHTML(String(text ?? ""));
const newId = () => foundry.utils.randomID();
const tick = on => (on ? " checked" : "");

/** XP of an objective by grade (Table 7.6, p.431), read from the table's own rows. */
export function gradeXP() {
  const xp = {};
  for (const row of GC_DATA.tables.objectives ?? []) if (!(row.grade in xp)) xp[row.grade] = row.xp;
  return xp;
}

/** The Add objective form, as markup; with `values` (an objective) it is the Edit form, with no "Add another". */
export function objectiveForm({ another = false, values = null } = {}) {
  const xp = gradeXP(),
    chosen = values ? Number(values.grade) || 1 : 1;
  // A grade the GC set above the rules' 5 stays a choice, so an unrelated edit does not lower it.
  const grades = [1, 2, 3, 4, 5, ...(Number.isSafeInteger(chosen) && chosen > 5 ? [chosen] : [])]
    .map(
      grade =>
        `<option value="${grade}"${grade === chosen ? " selected" : ""}>${esc(loc`Grade ${grade} (${xp[grade] ?? grade * 25} XP)`)}</option>`
    )
    .join("");
  return `<div class="spycraft2-roll-options">
    <label>${esc(loc`Name`)} <input name="name" maxlength="${NAME_MAX}" value="${esc(values?.name ?? "")}" data-sc2-first autofocus /></label>
    <label>${esc(loc`Grade (Table 7.6, p.431)`)} <select name="grade">${grades}</select></label>
    <label><input type="checkbox" name="critical"${tick(values?.critical)} /> ${esc(loc`Critical objective (failing it causes exposure)`)}</label>
    <label><input type="checkbox" name="secondary"${tick(values?.secondary)} /> ${esc(loc`Secondary objective (p.430)`)}</label>
    ${values ? "" : `<label><input type="checkbox" name="another"${tick(another)} /> ${esc(loc`Add another`)}</label>`}
  </div>`;
}

/**
 * Add objective…: name, grade, critical, secondary. The objective is listed in the story scene it was added from.
 * @returns {Promise<object|null>} the last objective added, or null when none was
 */
export async function addObjectiveDialog({ missionId, sceneId = null, another = false } = {}) {
  const input = await cancellable(options => consoleDialog("input", options), {
    window: { title: loc`Add objective` },
    position: { width: 560 },
    rejectClose: false,
    content: objectiveForm({ another }),
    ok: { label: loc`Add objective` },
    buttons: [cancelButton()],
    render: (event, dialog) => {
      const root = dialog?.element ?? event?.target;
      freeCancel(root);
      holdUntilValid(root, values => (String(values.name ?? "").trim() ? "" : loc`Name the objective.`));
    }
  });
  if (!input) return null;
  const added = await runPlanOp("addObjective", {
    journalId: missionId,
    id: newId(),
    name: input.name,
    grade: Number(input.grade),
    critical: !!input.critical,
    secondary: !!input.secondary,
    sceneId
  });
  if (!input.another) return added;
  if (added?.name) ui.notifications.info(loc`Added ${added.name}.`);
  return (await addObjectiveDialog({ missionId, sceneId, another: true })) ?? added;
}

/** The kinds line of Add antagonist (pp.441, 452). */
export const antagonistKindsLine = () =>
  loc`Standard: its XP once a mission. Special: four times its XP, once. Full special (built like an agent): 300 XP each story scene it is faced in.`;

/**
 * The Add antagonist form, as markup.
 * @param {{ uuid: string, name: string, source: string, kind?: string }[]} choices  from `npcChoices`
 */
export function antagonistForm(choices = [], { uuid = "", another = false } = {}) {
  const groups = new Map();
  for (const choice of choices) groups.set(choice.source, [...(groups.get(choice.source) ?? []), choice]);
  const list = [...groups]
    .map(
      ([source, rows]) =>
        `<optgroup label="${esc(source)}">${rows
          .map(
            row =>
              `<option value="${esc(row.uuid)}"${row.uuid === uuid ? " selected" : ""}>${esc(row.name)}${
                row.kind ? ` (${esc(row.kind)})` : ""
              }</option>`
          )
          .join("")}</optgroup>`
    )
    .join("");
  return `<div class="spycraft2-roll-options">
    <label>${esc(loc`Search`)} <input name="search" type="search" autocomplete="off" data-sc2-first autofocus /></label>
    <label>${esc(loc`NPC`)} <select name="uuid" size="8" class="sc2-pick-list">
      <option value=""${uuid ? "" : " selected"}>${esc(loc`No NPC actor: name it below`)}</option>${list}</select></label>
    <p><button type="button" data-create-npc>${esc(loc`Create an NPC…`)}</button></p>
    <label>${esc(loc`Name, if not the NPC's own`)} <input name="name" maxlength="${NAME_MAX}" /></label>
    <label>${esc(loc`Type`)} <select name="type">
      <option value="">${esc(loc`From the NPC`)}</option>
      <option value="standard">${esc(loc`Standard`)}</option>
      <option value="special">${esc(loc`Special`)}</option></select></label>
    <p class="hint">${esc(antagonistKindsLine())}</p>
    <label>${esc(loc`XP, when not read from the NPC's build (p.441)`)} <input type="number" name="xp" min="0" value="0" /></label>
    <label><input type="checkbox" name="full" /> ${esc(loc`Full special NPC (p.452)`)}</label>
    <label>${esc(loc`To place`)} <input type="number" name="place" min="0" max="99" value="1" /></label>
    <label><input type="checkbox" name="another"${tick(another)} /> ${esc(loc`Add another`)}</label>
  </div>`;
}

/** Search narrows the list; with no match nothing stays chosen but "No NPC actor". */
function wireSearch(root) {
  const search = root?.querySelector('[name="search"]'),
    list = root?.querySelector('[name="uuid"]');
  if (!search || !list) return;
  search.addEventListener("input", () => {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let first = null;
    for (const option of list.options) {
      if (!option.value) continue;
      const shown = words.every(word => option.textContent.toLowerCase().includes(word));
      option.hidden = !shown;
      if (shown && !first) first = option;
    }
    for (const group of list.querySelectorAll("optgroup"))
      group.hidden = [...group.children].every(option => option.hidden);
    const was = list.value;
    if (list.selectedOptions[0]?.hidden) list.value = words.length && first ? first.value : "";
    else if (words.length && first && !list.value) list.value = first.value;
    // The dialog's Add waits for an NPC or a name: tell it the choice changed.
    if (list.value !== was) list.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

/** "Create an NPC…": a new NPC actor, named as typed, joins the list chosen and its sheet opens. */
function wireCreate(root) {
  root?.querySelector("[data-create-npc]")?.addEventListener("click", async () => {
    const list = root.querySelector('[name="uuid"]'),
      name = root.querySelector('[name="name"]')?.value.trim() || loc`New NPC`;
    const actor = await Actor.implementation.create({ name, type: "npc" });
    if (!actor || !list?.isConnected) return actor?.sheet?.render(true);
    const option = root.ownerDocument.createElement("option");
    option.value = actor.uuid;
    option.textContent = actor.name;
    list.options[0].after(option);
    list.value = actor.uuid;
    // Add antagonist may be held until an NPC or a name is given: tell it one was chosen.
    list.dispatchEvent(new Event("change", { bubbles: true }));
    actor.sheet?.render(true);
  });
}

/** The world actor for a chosen NPC: a compendium NPC is imported once and reused after that. */
async function worldActor(uuid) {
  let actor = uuid ? await fromUuid(uuid) : null;
  // Checked before an import: a compendium actor that is not an NPC is never brought into the world.
  if (uuid && actor?.type !== "npc") throw new Refusal(loc`That NPC could not be found.`);
  if (actor?.pack) {
    const { importedCopy } = await import("../../../add-npc.mjs");
    const sidebar = globalThis.ui?.sidebar,
      before = sidebar?.tabGroups?.primary;
    actor =
      importedCopy(uuid, game.actors, actor) ??
      (await game.actors.importFromCompendium(game.packs.get(actor.pack), actor.id, {}, { spycraft2Placing: true }));
    // Foundry shows the Actors directory after an import; the GC is working in the console.
    if (before && sidebar?.tabGroups?.primary !== before) sidebar.changeTab?.(before, "primary");
  }
  if (uuid && actor?.type !== "npc") throw new Refusal(loc`That NPC could not be found.`);
  return actor ?? null;
}

/** What `addAntagonist` (rows.mjs) is told for the dialog's answers and the actor chosen, if any. */
export function antagonistArgs(input, actor = null, chosen = null) {
  // A compendium NPC keeps its compendium uuid as the row's identity, as a compendium NPC dropped on the mission
  // does (gc/mission.mjs): picked twice, it is found as the same antagonist and its XP counts once.
  const source = String(chosen ?? "").startsWith("Compendium.") ? String(chosen) : null,
    base = actor?.isToken ? (actor.token?.baseActor ?? actor) : actor,
    // A world copy imported from a compendium counts as that compendium NPC's type (XP once, the same row found);
    // an unlinked token of that copy too, read from its base actor. The token keeps its own uuid to be placed.
    copied = base?._stats?.compendiumSource ?? null;
  // An unfinished build has no reward (`xp: null`): the XP typed in the dialog is used then.
  const reward = actor?.system?.npcBuild?.xp,
    built = typeof reward === "number" || (typeof reward === "string" && reward.trim()) ? Number(reward) : NaN;
  return {
    name: String(input.name ?? "").trim() || actor?.name || "",
    uuid: source ?? actor?.uuid ?? null,
    typeKey: source ?? copied ?? base?.uuid ?? null,
    actorName: actor ? actor.token?.name || actor.name : null,
    xp: Number.isFinite(built) ? built : Number(input.xp) || 0,
    type: input.type || (["special", "villain"].includes(actor?.system?.npcType) ? "special" : "standard"),
    full: !!input.full,
    place: Math.trunc(Number(input.place ?? 1)) || 0
  };
}

/**
 * Add antagonist…: an NPC from the world or a compendium, or a name alone; its type, XP and how many to place. The
 * row is listed in the story scene it was added from. Nothing is placed on a map.
 * @returns {Promise<object|null>} the last antagonist added, or null when none was
 */
export async function addAntagonistDialog({ missionId, sceneId = null, uuid = "", another = false } = {}) {
  const { npcChoices } = await import("../../../add-npc.mjs");
  const choices = await npcChoices();
  // A dropped compendium NPC is in the list already; a dropped token's actor may not be.
  const dropped = uuid && !choices.some(choice => choice.uuid === uuid) ? await fromUuid(uuid) : null;
  if (dropped) choices.unshift({ uuid, name: dropped.name, source: loc`Dropped`, kind: "" });
  const input = await cancellable(options => consoleDialog("input", options), {
    window: { title: loc`Add antagonist` },
    position: { width: 560 },
    rejectClose: false,
    content: antagonistForm(choices, { uuid, another }),
    ok: { label: loc`Add antagonist` },
    buttons: [cancelButton()],
    render: (event, dialog) => {
      const root = dialog?.element ?? event?.target;
      freeCancel(root);
      holdUntilValid(root, values =>
        values.uuid || String(values.name ?? "").trim() ? "" : loc`Choose an NPC, or name the antagonist.`
      );
      wireSearch(root);
      wireCreate(root);
    }
  });
  if (!input) return null;
  const actor = await worldActor(input.uuid);
  const added = await runPlanOp("addAntagonist", {
    journalId: missionId,
    id: newId(),
    sceneId,
    ...antagonistArgs(input, actor, input.uuid)
  });
  if (!input.another) return added;
  if (added?.name) ui.notifications.info(loc`Added ${added.name}.`);
  return (await addAntagonistDialog({ missionId, sceneId, another: true })) ?? added;
}
