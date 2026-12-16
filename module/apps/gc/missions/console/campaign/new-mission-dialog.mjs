/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * The New mission dialog (docs/design/gc-console.md 6.2): shows it over the world as it stands and answers the
 * tidied form, or null when cancelled. The rules are in new-mission.mjs.
 */
import { loc } from "../../../../../i18n.mjs";
import { systemDialog, formValues } from "../../../../dialog-theme.mjs";
import { termMeans } from "../../../../glossary.mjs";
import { rememberChoice, rememberedChoice } from "../../choices.mjs";
import { newMissionModel, newMissionRefusal, suggestCode, threatLine, tidyMissionForm } from "./new-mission.mjs";

export const NEW_MISSION_TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/campaign/new-mission.hbs";

/** The dialog's own words and what it offers, for its template. */
export function newMissionContext(world, uid = "new-mission", initial = null) {
  return {
    ...newMissionModel(world, initial),
    uid,
    first: { name: true },
    terms: {
      season:
        termMeans(loc`Season`) ?? loc`A run of linked missions that share the same season qualities (pp.405, 425).`,
      caliber: termMeans(loc`Caliber`) ?? loc`How much support the team gets, I to V.`,
      threat: termMeans(loc`Threat Level`) ?? loc`How dangerous the mission's opposition is, 1 to 20 (p.423).`
    },
    t: {
      name: loc`Name`,
      code: loc`Code`,
      codeHint: loc`Two or three letters for map badges. Left empty, it is made from the name.`,
      copyFrom: loc`Copy from`,
      season: loc`Season`,
      seasonHint: loc`Groups linked missions and sets their qualities.`,
      date: loc`In-world date`,
      year: loc`Year`,
      month: loc`Month`,
      day: loc`Day`,
      caliber: loc`Caliber`,
      caliberHint: loc`How much support the team gets.`,
      team: loc`Team`,
      noAgents: loc`No agents yet. Players make characters, then you tick them here.`,
      threat: loc`Threat Level`,
      adjust: loc`Adjust…`,
      adjustLabel: loc`Threat Level adjustment`,
      mapsFolder: loc`Make a maps folder`,
      mapsFolderPick: loc`Maps folder`,
      more: loc`More details`,
      threatLevel: loc`Threat Level in play`,
      state: loc`State`,
      stateHint: loc`Marking it filed, or Planned again, changes nothing on agents: no XP, standing, healing or rolls.`,
      notes: loc`Notes`,
      notesHint: loc`For you alone, on the mission's GC notes page: the hook, the target, the twist. Players never see it.`,
      ownYear: loc`Own year (flashback or time-travel mission)`,
      ownYearHint: loc`For a mission set in the past or sent back in time: its prices and gear follow this year (pp.407, 425).`,
      override: loc`Fixed Threat Level`,
      overrideHint: loc`For a published mission that states its own Threat Level. Left empty, the team's levels decide.`,
      published: loc`Published`,
      publishedHint: loc`A published mission keeps its own count of dramatic story scenes and hides the warning about each story scene's XP.`
    }
  };
}

/** A form's values (`formValues`: flat names, ticks as booleans) as the rules read a form. */
export function missionFormOf(values = {}) {
  return tidyMissionForm({
    ...values,
    date: { year: values.year, month: values.month, day: values.day },
    team: Object.keys(values)
      .filter(key => key.startsWith("team.") && values[key] === true)
      .map(key => key.slice(5)),
    mapsFolder: values.mapsFolder === true
  });
}

/** The live parts: the code follows the name until it is typed, and the Threat Level line follows the ticks. */
export function wireNewMission(root) {
  const form = root?.querySelector?.("form") ?? root;
  const name = form?.querySelector?.('[name="name"]'),
    code = form?.querySelector?.('[name="code"]'),
    line = form?.querySelector?.(".gc-mission-threat-line"),
    year = form?.querySelector?.('[name="year"]'),
    season = form?.querySelector?.('[name="seasonId"]');
  if (!name || !code || form.dataset.gcNewMission) return;
  form.dataset.gcNewMission = "true";
  // More details stays as the GC last left it, on this client (plan v18, 19.3).
  const more = form.querySelector?.("details.gc-mission-more");
  more?.addEventListener?.("toggle", () => rememberChoice("newMission", "moreOpen", more.open));
  code.addEventListener("input", () => (typed = code.value.trim() !== ""));
  name.addEventListener("input", () => {
    if (!typed) code.value = suggestCode(name.value);
  });
  // A mission that has a code keeps it; only an empty one follows the name.
  let typed = code.value.trim() !== "";
  const threat = () => {
    const levels = [...form.querySelectorAll('input[name^="team."]:checked')].map(box => Number(box.dataset.level)),
      fixed = Number(form.querySelector('[name="threatOverride"]')?.value);
    if (!line || !form.querySelector('[name="threatAdjust"]')) return;
    line.textContent =
      Number.isSafeInteger(fixed) && fixed >= 1 && fixed <= 20
        ? loc`${fixed}, fixed.`
        : threatLine(levels, Number(form.querySelector('[name="threatAdjust"]')?.value) || 0);
  };
  // The rules' wish for a year is a warning under the date, never a refusal (Sacha, 2026-12-16).
  const warn = form?.querySelector?.(".gc-mission-warn"),
    ownYear = form?.querySelector?.('[name="ownYear"]');
  const needsYear = () => {
    if (!warn) return;
    const option = season?.selectedOptions?.[0],
      wanted = option?.dataset.needsYear === "true" && !year?.value && !ownYear?.value;
    warn.textContent = wanted ? (option.dataset.yearWarning ?? "") : "";
    warn.hidden = !wanted;
  };
  form.addEventListener("change", event => {
    if (event.target?.name?.startsWith?.("team.") || ["threatAdjust", "threatOverride"].includes(event.target?.name))
      threat();
    if ([season, year, ownYear].includes(event.target)) needsYear();
  });
  form.addEventListener("input", event => {
    if ([year, ownYear].includes(event.target)) needsYear();
  });
  needsYear();
}

/**
 * Ask for a new mission.
 * @param {object} world  see new-mission.mjs
 * @returns {Promise<object|null>}  the tidied form, or null when cancelled
 */
/** Where a maps folder would go (the maps workstream): a sentence when Foundry's folder depth puts it at the top level. */
async function mapsPlaceNote() {
  try {
    return (await import("../../maps.mjs")).mapsFolderPlaceNow().note ?? null;
  } catch (error) {
    // The note is a hint only: New mission opens without it.
    console.error(loc`Field Agent's Handbook | Maps folder`, error);
    return null;
  }
}

export async function askNewMission(world, { dialog = systemDialog.input, mapsNote = undefined } = {}) {
  const render = foundry.applications.handlebars.renderTemplate;
  if (mapsNote === undefined) mapsNote = await mapsPlaceNote();
  let answer = null;
  const result = await dialog({
    window: { title: loc`New mission` },
    rejectClose: false,
    content: await render(NEW_MISSION_TEMPLATE, {
      ...newMissionContext(world, foundry.utils.randomID()),
      moreOpen: rememberedChoice("newMission", "moreOpen", false),
      mapsNote
    }),
    ok: {
      label: loc`Create`,
      callback: (event, button) => {
        answer = missionFormOf(formValues(button.form));
        return answer;
      }
    },
    validate: values => newMissionRefusal(missionFormOf(values), world) || null,
    render: (event, app) => wireNewMission(app?.element ?? event?.target)
  });
  return result ? answer : null;
}
