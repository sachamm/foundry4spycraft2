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
import { newMissionModel, newMissionRefusal, suggestCode, threatLine, tidyMissionForm } from "./new-mission.mjs";

export const NEW_MISSION_TEMPLATE = "systems/spycraft2/templates/apps/gc/missions/campaign/new-mission.hbs";

/** The dialog's own words and what it offers, for its template. */
export function newMissionContext(world, uid = "new-mission") {
  return {
    ...newMissionModel(world),
    uid,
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
      mapsFolder: loc`Make a maps folder`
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
  let typed = false;
  code.addEventListener("input", () => (typed = code.value.trim() !== ""));
  name.addEventListener("input", () => {
    if (!typed) code.value = suggestCode(name.value);
  });
  const threat = () => {
    const levels = [...form.querySelectorAll('input[name^="team."]:checked')].map(box => Number(box.dataset.level));
    if (line) line.textContent = threatLine(levels, Number(form.querySelector('[name="threatAdjust"]')?.value) || 0);
  };
  const needsYear = () => {
    if (year) year.required = season?.selectedOptions?.[0]?.dataset.needsYear === "true";
  };
  form.addEventListener("change", event => {
    if (event.target?.name?.startsWith?.("team.") || event.target?.name === "threatAdjust") threat();
    if (event.target === season) needsYear();
  });
  needsYear();
}

/**
 * Ask for a new mission.
 * @param {object} world  see new-mission.mjs
 * @returns {Promise<object|null>}  the tidied form, or null when cancelled
 */
export async function askNewMission(world, { dialog = systemDialog.input } = {}) {
  const render = foundry.applications.handlebars.renderTemplate;
  let answer = null;
  const result = await dialog({
    window: { title: loc`New mission` },
    rejectClose: false,
    content: await render(NEW_MISSION_TEMPLATE, newMissionContext(world, foundry.utils.randomID())),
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
