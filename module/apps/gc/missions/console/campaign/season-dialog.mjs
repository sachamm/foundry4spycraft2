/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The Campaign view's season dialogs (docs/design/gc-console.md 4.8): New season…, Edit season…, Switch… (put a
 * season in force) and Delete…. Each ends in one of the season operations of `missions/seasons.mjs`, by name.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal } from "../../../../../error-notices.mjs";
import { CAMPAIGN_QUALITIES } from "../../../../../rules/gc/campaign.mjs";
import { systemDialog, formValues } from "../../../../dialog-theme.mjs";
import { seasonOp } from "../../seasons-ops.mjs";
import { postCampaignUndo } from "./campaign-undo.mjs";
import { seasonInForce, seasonSwitchPreview } from "../../seasons.mjs";
import {
  seasonDeletion,
  seasonEdits,
  seasonFormModel,
  seasonFormRefusal,
  seasonFormValues,
  seasonOfForm
} from "./season-form.mjs";
import { campaignWorld } from "./world.mjs";

export const SEASON_TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/campaign/season.hbs";

/**
 * Run a season operation (C's `seasonOp`), which leaves the operation's Undo note in chat. Null when the GC cancelled
 * the write path's own question.
 */
const postUndo = (label, op, args) => postCampaignUndo({ label, op, args });
async function run(name, args) {
  const result = await seasonOp(name, args, { postUndo });
  if (result?.cancelled) return null;
  if (!result?.ok) throw new Refusal(result?.message || loc`The change could not be made (${result?.status ?? "?"}).`);
  return result;
}
const stored = (world, id) => {
  const season = world.seasons?.[id];
  if (!season) throw new Refusal(loc`That season is no longer in this world.`);
  return season;
};

/** The season form's context, with its words. */
export function seasonContext(season, lists) {
  return {
    ...seasonFormModel(season, lists),
    t: {
      name: loc`Name`,
      qualities: loc`Season qualities`,
      qualitiesHint: loc`What every mission of this season has (pp.405–408). Hover a quality for what it does.`,
      year: loc`Historical year`,
      yearDates: loc`Each mission's date: prices and gear follow the year a mission is dated`,
      yearFixed: loc`One fixed year for the whole season`,
      fixedYear: loc`Year`,
      flashback: loc`Played as a flashback`,
      flashbackHint: loc`For a season set before the campaign's present: the game clock stays where it is while its missions are played.`,
      introMap: loc`Default Intel Phase map`,
      introMapHint: loc`Linked into the Intel Phase of each new mission of this season.`,
      notes: loc`Notes`
    }
  };
}

/** The Historical block shows only while Historical is ticked; the year field only for a fixed year. */
export function wireSeasonForm(root) {
  const form = root?.querySelector?.("form") ?? root,
    block = form?.querySelector?.(".gc-season-year"),
    tick = form?.querySelector?.('[data-historical="true"]');
  if (!block || form.dataset.gcSeasonForm) return;
  form.dataset.gcSeasonForm = "true";
  const sync = () => {
    block.hidden = !tick?.checked;
    const fixed = form.querySelector('[name="yearMode"][value="fixed"]')?.checked === true;
    for (const name of ["fixedYear", "flashback"]) {
      const field = form.querySelector(`[name="${name}"]`);
      // Hidden with Historical unticked, so never left to block the save.
      if (field) field.disabled = !fixed || !tick?.checked;
    }
  };
  form.addEventListener("change", sync);
  sync();
}

/** New season… (no id) or Edit season…. True when a season was saved. */
export async function openSeasonDialog(id = null, { dialog = systemDialog.input } = {}) {
  const world = campaignWorld(),
    season = id ? stored(world, id) : null,
    maps = [...(globalThis.game?.scenes ?? [])].map(scene => ({ id: scene.id, name: scene.name }));
  let typed = null;
  const answer = await dialog({
    window: { title: season ? loc`Edit season: ${season.name}` : loc`New season` },
    rejectClose: false,
    content: await foundry.applications.handlebars.renderTemplate(
      SEASON_TEMPLATE,
      seasonContext(season, { qualities: CAMPAIGN_QUALITIES, maps })
    ),
    ok: {
      label: season ? loc`Save` : loc`Create`,
      callback: (event, button) => {
        typed = formValues(button.form);
        return typed;
      }
    },
    validate: values => seasonFormRefusal(values) || null,
    render: (event, app) => wireSeasonForm(app?.element ?? event?.target)
  });
  if (!answer || !typed) return false;
  const next = seasonOfForm(typed);
  // Qualities this build has no box for stay on the season.
  if (season) {
    const known = new Set(CAMPAIGN_QUALITIES.map(quality => quality.id));
    next.qualities = [...next.qualities, ...(season.qualities ?? []).filter(id => !known.has(id))];
  }
  // An edit sends only what the GC changed in the form, so another GC's change to another field stands.
  const changes = season ? seasonEdits(seasonOfForm(seasonFormValues(season)), next) : null;
  if (season && !Object.keys(changes).length) return false;
  const done = season
    ? await run("updateSeason", { id, changes })
    : await run("createSeason", { id: foundry.utils.randomID(), season: next });
  return !!done;
}

/** Switch…: put a season in force, after showing what that adds and removes. True when switched. */
export async function switchSeason(id) {
  const world = campaignWorld(),
    to = { id, ...stored(world, id) },
    from = seasonInForce(world.seasons, world.campaign);
  if (from?.id === id) throw new Refusal(loc`${to.name} is already the season in force.`);
  const preview = seasonSwitchPreview(from, to);
  const sure = await systemDialog.confirm({
    window: { title: preview.title },
    content: `<ul class="gc-season-switch">${preview.lines.map(line => `<li>${esc(line)}</li>`).join("")}</ul>`,
    yes: { label: loc`Switch` },
    rejectClose: false
  });
  if (!sure) return false;
  return !!(await run("setSeason", { id }));
}

/** Delete…: refused for the season in force and the last one; missions that use it move to another first. */
export async function deleteSeason(id) {
  const world = campaignWorld(),
    season = stored(world, id),
    state = seasonDeletion(id, world);
  if (state.refusal) throw new Refusal(state.refusal);
  const options = state.moveTo
    .map(entry => `<option value="${esc(entry.value)}">${esc(entry.label)}</option>`)
    .join("");
  const answer = await systemDialog.input({
    window: { title: loc`Delete ${season.name}` },
    rejectClose: false,
    content: state.missions
      ? `<div class="spycraft2-roll-options"><label>${esc(state.moveLine)} <select name="to" data-sc2-first>${options}</select></label></div>`
      : `<p>${esc(loc`No mission uses ${season.name}. Its qualities and notes are removed with it.`)}</p>`,
    ok: { label: loc`Delete` }
  });
  if (!answer) return false;
  if (state.missions && !(await run("moveSeasonMissions", { from: id, to: answer.to }))) return false;
  if (!state.missions) return !!(await run("deleteSeason", { id }));
  // The missions have moved; if the delete then stops, say so rather than leave the move unexplained.
  const name = season.name,
    partly = loc`The missions of ${name} moved, but ${name} was not deleted. Delete it again to finish.`;
  const deleted = await run("deleteSeason", { id }).catch(error => {
    throw new Refusal(`${partly} ${error?.message ?? ""}`.trim());
  });
  if (!deleted) globalThis.ui?.notifications?.warn(partly);
  return !!deleted;
}
