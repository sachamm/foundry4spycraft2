/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

/**
 * What Export JSON… and Import… ask in the Campaign view: whether the mission's state goes along, or its plan alone.
 * A Planned mission has no state to leave out, so neither asks about one.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { consoleDialog } from "../dialog.mjs";

const stateWord = state => ({ active: loc`Active`, ended: loc`Ended`, filed: loc`Filed` })[state] ?? loc`Planned`;

/** One tick box and its hints. Answers true or false, or null when the GC cancels. */
async function ask({ title, ok, hints, blocked = null }, dialog) {
  const answer = await dialog("input", {
    window: { title },
    rejectClose: false,
    content: `<div class="spycraft2-roll-options"><label><input type="checkbox" name="includeState" ${
      blocked ? "disabled" : "checked data-sc2-first"
    }> ${esc(loc`Include the mission state`)}</label>${[blocked, ...hints]
      .filter(Boolean)
      .map(hint => `<p class="hint">${esc(hint)}</p>`)
      .join("")}</div>`,
    ok: { label: ok }
  });
  return answer ? !blocked && answer.includeState === true : null;
}

const legacyHint = legacy =>
  legacy ? loc`This mission was filed by an older version: without its state, only its name and team are kept.` : null;

/**
 * Whether an export holds the mission's state.
 * @param {{ name: string, state: string, legacy?: boolean }} mission
 * @returns {Promise<boolean|null>}  null when the GC cancels
 */
export async function askExportState({ name, state, legacy = false }, { dialog = consoleDialog } = {}) {
  if (state === "planned") return true;
  return ask(
    {
      title: loc`${name}: export`,
      ok: loc`Export`,
      hints: [
        loc`Ticked: the file holds the mission as it stands (${stateWord(state)}), with its results. Unticked: it holds the plan alone, as a Planned mission.`,
        legacyHint(legacy)
      ]
    },
    dialog
  );
}

/**
 * Whether an import takes the state its file has. `inPlay` names the mission in play, if any: an Active or Ended
 * file cannot bring its state then, only its plan.
 * @param {{ name: string, state: string, legacy?: boolean, inPlay?: string|null }} file
 * @returns {Promise<boolean|null>}  null when the GC cancels
 */
export async function askImportState({ name, state, legacy = false, inPlay = null }, { dialog = consoleDialog } = {}) {
  if (state === "planned") return true;
  const live = state === "active" || state === "ended";
  return ask(
    {
      title: loc`${name}: import`,
      ok: loc`Import`,
      blocked:
        live && inPlay !== null
          ? loc`This file's mission is ${stateWord(state)}, and ${inPlay || loc`another mission`} is in play. End and file that one first to import the state; without it, this mission arrives Planned.`
          : null,
      hints: [
        live && inPlay !== null
          ? null
          : live
            ? loc`Ticked: the mission is put in play at once, ${stateWord(state)}, with its results. Unticked: it arrives Planned, with its plan alone.`
            : loc`Ticked: the mission arrives ${stateWord(state)}, with its results. Unticked: it arrives Planned, with its plan alone.`,
        legacyHint(legacy)
      ]
    },
    dialog
  );
}
