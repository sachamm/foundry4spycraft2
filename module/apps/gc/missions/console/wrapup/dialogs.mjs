/**
 * The End mission and File mission dialogs of the new console (GC Console plan 6.9, 6.10). The contents come from
 * the pure plans (`endPlan`, `filePlan`); `endDialogContent` and `fileDialogContent` only lay them out, and
 * `endChoices` reads the form back. The Foundry-bound halves gather the world, open the dialog and run the
 * operation with the digest of what was shown.
 */
import { loc } from "../../../../../i18n.mjs";
import { esc } from "../../../../../html.mjs";
import { Refusal, refuse } from "../../../../../error-notices.mjs";
import { characterName } from "../../../../../rules/token-numbers.mjs";
import { withUndo } from "../../../../undo.mjs";
import { missionSettlementDefaults } from "../../../mission-defaults.mjs";
import { getCampaign, getMission, getSceneState, missionEpoch, missionTeam } from "../../../state.mjs";
import { gcSay } from "../../../ui.mjs";
import { clockDate } from "../../dates.mjs";
import { missionOp } from "../../ops.mjs";
import { playerIds, plainJournal, shownPages } from "../../ownership.mjs";
import { DOWNTIME_PATH, criticalExposure, endPlan } from "../../plans/end.mjs";
import { filePlan, namedUuids } from "../../plans/file.mjs";
import { getSeasons } from "../../seasons.mjs";
import { consoleAction } from "../registry.mjs";
import { confirmKeyLabel, consoleDialog } from "../dialog.mjs";
import { standingOf } from "./settle.mjs";
import { rememberChoice, rememberedChoice } from "../../choices.mjs";
import { endChoices, endDialogContent, fileDialogContent, wireEndDialog } from "./dialog-content.mjs";

export { endChoices, endDialogContent, fileDialogContent, wireEndDialog };

function endWorldNow(record) {
  return {
    storySceneId: getSceneState().storySceneId ?? null,
    seasons: getSeasons(),
    campaign: getCampaign(),
    clock: clockDate(),
    team: missionTeam(record).map(actor => ({
      id: actor.id,
      name: characterName(actor),
      downtimeFrom: foundry.utils.getProperty(actor, DOWNTIME_PATH) ?? null
    })),
    triumph: missionSettlementDefaults().triumph === true
  };
}

/**
 * Charge the exposure for critical objectives not completed, as today's End does, with its Undo note. `same()` says
 * whether the setting still holds the mission just ended. Every deduction is matched by a row the mission accepted:
 * if the mission moved on, the save fails or throws, or the op turns a row away (another GC charged it, or ticked
 * its objective done meanwhile), that agent's deduction is taken back.
 */
async function chargeCriticalExposure(same = () => true) {
  const record = getMission(),
    periodKey = record?.periodKey ?? null,
    { dueFor } = criticalExposure(record),
    team = missionTeam(record),
    recorded = [],
    charged = new Map(),
    accepted = new Set();
  const takeBack = async ids => {
    for (const id of ids) {
      const entry = charged.get(id);
      if (!entry) continue;
      charged.delete(id);
      await entry.actor.update({
        [entry.path]: (foundry.utils.getProperty(entry.actor, entry.path) ?? 0) - entry.total
      });
    }
  };
  await withUndo(
    team,
    loc`Critical objectives: exposure charged`,
    async () => {
      try {
        for (const actor of team) {
          const currency = actor.system.affiliationType === "freelance" ? "netWorth" : "reputation",
            due = dueFor(actor.id);
          if (!due.length) continue;
          const total = due.reduce((sum, entry) => sum + entry.penalty[currency], 0),
            id = foundry.utils.randomID();
          await actor.update({ [`system.${currency}`]: (actor.system[currency] ?? 0) + total });
          // Known only once written, so a failed update is never taken back.
          charged.set(id, { actor, path: `system.${currency}`, total });
          recorded.push({
            id,
            actor: actor.id,
            name: loc`Critical objectives not completed`,
            currency,
            penalty: total,
            criticalObjectives: due.map(({ objective }) => objective.id),
            at: Date.now()
          });
        }
        if (!same()) throw new Refusal(loc`The mission in the setting changed after End. Exposure was not charged.`);
        const saved = await missionOp("addInfractions", { rows: recorded, periodKey });
        if (!saved.ok) throw new Refusal(saved.message ?? loc`The exposure rows could not be saved.`);
        for (const id of saved.result?.accepted ?? []) accepted.add(id);
        // Rows the mission turned away are not charged.
        await takeBack(recorded.map(row => row.id).filter(id => !accepted.has(id)));
      } catch (error) {
        await takeBack([...charged.keys()].filter(id => !accepted.has(id)));
        throw error;
      }
    },
    // Undo takes the exposure rows off too, so a later End mission can record them again.
    () => ({ addedInfractions: { period: missionEpoch(), ids: [...accepted] } })
  );
}

/** End mission… (the shell action `endMission`). */
export async function endMissionDialog(app = null) {
  const record = getMission(),
    endedJournal = settingJournalId(),
    world = endWorldNow(record),
    plan = endPlan(record, world);
  if (plan.refuse) return refuse(plan.refuse);
  // Shown whenever a critical objective exists. The wording names no objective: "What happened" can change which
  // ones are done, and the charge follows the ticks as confirmed.
  const critical = (record.objectives ?? []).some(objective => objective.critical)
    ? loc`Record exposure for each agent for any critical objective left not done above (pp.435–436)`
    : "";
  const input = await consoleDialog("input", {
    window: { title: loc`End mission: ${plan.name}` },
    content: endDialogContent(plan, {
      critical,
      reportPosted: record.reportPosted === true,
      fileNow: rememberedChoice("endMission", "fileNow", false) === true
    }),
    ok: { label: loc`End mission` },
    rejectClose: false,
    // Deliberate (dialog.mjs): a plain Enter never ends the mission, and every confirm waits for the base XP figure
    // typed in place (value-button.mjs) to reach its hidden field, so End reads the figure the GC typed.
    deliberate: { hint: loc`Press ${confirmKeyLabel()}, or End mission, to end it.` },
    render: (event, dialog) => wireEndDialog(dialog?.element ?? event?.target)
  });
  if (!input) return null;
  const choices = endChoices(plan, input);
  // The mission this End is for, as the dialog opened on it: the follow-ups below act on it only.
  const endedPeriod = record?.periodKey ?? null;
  if (settingJournalId() !== endedJournal || (getMission()?.periodKey ?? null) !== endedPeriod)
    return refuse(loc`The mission in the setting changed while this dialog was open. Open End mission again.`);
  // The digest is of the mission as the dialog read it, with the GC's choices: the lead refuses if it reads otherwise.
  // End is a dialog op, so its digest goes in the op's options (third argument); File's optional digest is one of
  // its args (plans/file.mjs), as both File call sites below send it.
  const result = await missionOp(
    "end",
    { ...world, at: Date.now(), choices },
    { digest: endPlan(record, world, choices).digest }
  );
  if (!result.ok) return refuse(result.message ?? loc`The mission could not be ended.`);
  // The follow-ups act on the mission just ended only: another GC may Resume it, or file it and start the next,
  // between them. Each checks the setting still holds that journal and period, ended.
  const stillEnded = () => {
    const now = getMission();
    if (settingJournalId() === endedJournal && (now?.periodKey ?? null) === endedPeriod && !now?.active) return true;
    refuse(loc`The mission in the setting changed after End. Finish from Wrap-up.`);
    return false;
  };
  // A critical objective ticked done in "What happened" is no longer charged.
  const after = criticalExposure(getMission());
  if (input.recordCritical === true && missionTeam(getMission()).some(actor => after.dueFor(actor.id).length)) {
    if (!stillEnded()) return result;
    // A charge refused is said, and the End goes on: the mission has ended whatever the charge did.
    await chargeCriticalExposure(() => {
      const now = getMission();
      return settingJournalId() === endedJournal && (now?.periodKey ?? null) === endedPeriod && !now?.active;
    }).catch(error => refuse(error?.message ?? String(error)));
  }
  const own = Number.isSafeInteger(choices.baseXP);
  await gcSay(
    `<b>${esc(loc`Mission ${plan.name} ended.`)}</b> ${esc(
      own
        ? loc`Base XP ${choices.baseXP.toLocaleString("en-US")}, set by you. Resume mission reopens it.`
        : loc`Its details stay for the XP report, each agent's XP and standing. Resume mission reopens it.`
    )}`,
    { whisper: true }
  );
  await rememberChoice("endMission", "fileNow", input.fileNow === true);
  // One confirm for the common case (plan v18, 19.2): the XP report goes out, and File it now files with File's
  // defaults; open steps (standing, settlements) stay in Wrap-up as File allows.
  if (input.postReport === true) {
    if (!stillEnded()) return result;
    await consoleAction("postXPReport")?.call(app, null, null, app);
  }
  if (input.fileNow === true) {
    if (!stillEnded()) return result;
    if (host.requests?.()) await fileMissionDialog(app);
    else await fileWithDefaults(app);
  }
  return result;
}

/** File the setting's mission with the File dialog's defaults, without the dialog ("File it now" in End). */
export async function fileWithDefaults(app = null) {
  const record = getMission(),
    world = fileWorldNow(record, settingJournalId()),
    plan = filePlan(record, world);
  if (plan.refuse) return refuse(plan.refuse);
  const choices = { moveMaps: plan.maps ? plan.maps.ticked !== false : true, hidePages: plan.hide?.ticked === true },
    result = await missionOp("file", { ...world, choices, digest: filePlan(record, world, choices).digest });
  if (!result.ok) return refuse(result.message ?? loc`The mission could not be filed.`);
  const next = host.waitingStart?.() ?? null;
  host.forgetWaitingStart?.();
  if (next) await host.openStartMission?.(next.id, app);
  return result;
}

/* ----------------------------------------------------------------------------------------------- File mission */

/** The File mission dialog's body. */

/**
 * What the File dialog borrows from the Start dialogs and the maps module. The view fills it in, so this file loads
 * without Foundry for the tests.
 */
const host = {};
export const setFileHost = parts => Object.assign(host, parts);

const settingJournalId = () => game.settings.get("spycraft2", "mission")?.missionId ?? null;

/** What `filePlan` and the `file` operation need from the world. */
function fileWorldNow(record, journalId) {
  const journal = game.journal?.get(journalId) ?? null,
    standing = standingOf(record);
  const names = namedUuids(record, journalId)
    .map(uuid => {
      const document = fromUuidSync(uuid, { strict: false });
      if (!document?.name) return null;
      const text =
        document.type === "agent" && document.system?.level
          ? loc`${characterName(document)}, level ${document.system.level}`
          : document.name;
      return { uuid, text };
    })
    .filter(Boolean);
  return {
    journalId,
    team: [
      ...standing.settled.map(agent => ({ ...agent, settled: true })),
      ...standing.owed.map(agent => ({ ...agent, settled: false })),
      ...standing.waived.map(agent => ({ ...agent, settled: false, waived: true }))
    ],
    names,
    shown: journal
      ? shownPages(plainJournal(journal), { players: playerIds() }).map(page => ({ id: page.id, name: page.name }))
      : [],
    maps: host.filingMovesFor?.(journalId) ?? null,
    next: host.waitingStart?.() ?? null
  };
}

/**
 * File mission… (the shell action `fileMission`). An open step's button closes the dialog, runs that step and
 * opens the dialog again, so its lines are always the mission as it now reads.
 */
export async function fileMissionDialog(app = null) {
  for (;;) {
    const record = getMission(),
      journalId = settingJournalId(),
      world = fileWorldNow(record, journalId),
      plan = filePlan(record, world);
    if (plan.refuse) return refuse(plan.refuse);
    const requests = host.requests?.() ?? 0;
    let step = null;
    const input = await consoleDialog("input", {
      window: { title: loc`File mission: ${plan.name}` },
      content: fileDialogContent(plan, requests),
      ok: { label: plan.open.length || requests ? loc`${plan.ok} and leave open work for later` : plan.ok },
      rejectClose: false,
      render: (event, dialog) => {
        const root = dialog?.element ?? event?.target;
        for (const button of root?.querySelectorAll?.("[data-file-step]") ?? [])
          button.addEventListener("click", () => {
            step = button.dataset.fileStep;
            dialog.close();
          });
      }
    });
    if (step) {
      // Only for the mission this dialog was opened on: another GC may have filed it and started the next since.
      const now = getMission();
      if (settingJournalId() !== journalId || (now?.periodKey ?? null) !== (record?.periodKey ?? null))
        return refuse(loc`The mission in the setting changed since this dialog opened. Open File mission again.`);
      await consoleAction(step)?.call(app, null, null, app);
      continue;
    }
    if (!input) return null;
    if ((host.requests?.() ?? 0) !== requests) continue;
    // A locked tick is disabled, so the form leaves it out: the plan's own answer stands.
    const moveMaps = !plan.maps
      ? true
      : plan.maps.locked || !("moveMaps" in input)
        ? plan.maps.ticked !== false
        : input.moveMaps === true;
    const choices = { moveMaps, hidePages: input.hidePages === true },
      result = await missionOp("file", {
        ...world,
        choices,
        digest: filePlan(record, world, choices).digest
      });
    if (!result.ok) return refuse(result.message ?? loc`The mission could not be filed.`);
    const next = host.waitingStart?.() ?? null;
    host.forgetWaitingStart?.();
    // "File and start Paper Moon": the Start dialog opens on the mission that was waiting (6.5).
    if (next) await host.openStartMission?.(next.id, app);
    return result;
  }
}

/**
 * File it… for a mission that says it is in play but is not the setting's (D's stray dialog, `setStrayFiler`): one
 * confirm, then `file` with only its journal id, which files it as it stands and moves nothing on agents.
 */
export async function fileStrayDialog(journalId) {
  const name = game.journal?.get(journalId)?.name ?? "";
  const yes = await consoleDialog("confirm", {
    window: { title: loc`File mission: ${name}` },
    content: `<p>${esc(loc`${name} is filed as it stands. No XP, standing or anything else on the agents changes.`)}</p>`,
    yes: { label: loc`File it` },
    rejectClose: false
  });
  if (!yes) return null;
  const result = await missionOp("file", { journalId });
  return result.ok ? result : refuse(result.message ?? loc`The mission could not be filed.`);
}
